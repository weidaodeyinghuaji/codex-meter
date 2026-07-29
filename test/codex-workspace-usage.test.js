const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  extractSkillNamesFromFunctionCall,
  parseCodexRolloutFile,
} = require("../src/lib/codex-rollout-parser");
const { buildSnapshot, WorkspaceUsageStore } = require("../src/codex-usage/workspace-usage");
const {
  buildCostSummary,
  estimateUsageCost,
  resolveModelPrice,
} = require("../src/codex-usage/codex-cost");
const { ExchangeRateReader, parseEcbRates } = require("../src/codex-usage/exchange-rate");
const { QuotaHistoryStore, normalizeRecord } = require("../src/codex-usage/quota-history");
const { parseConfig, scanCodexComponents } = require("../src/codex-usage/codex-components");
const { createCodexUsageServer } = require("../src/codex-usage/server");
const {
  normalizeEverythingSkillResponse,
  normalizeSkillsMpResponse,
  parseCompactNumber,
  parseOfficialSources,
  parseSkillLeaderboard,
} = require("../src/codex-usage/skill-market");
const {
  CodexRateLimitReader,
  mapCodexRateLimits,
  mergeLimits,
  usableFallbackWindow,
} = require("../src/codex-usage/codex-rate-limits");

function tokenCount(timestamp, totals) {
  return {
    timestamp,
    type: "event_msg",
    payload: { type: "token_count", info: { total_token_usage: totals } },
  };
}

test("Codex parser keeps metadata and emits daily totals for cached range queries", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-usage-parser-"));
  const filePath = path.join(dir, "rollout-test.jsonl");
  const events = [
    {
      timestamp: "2026-06-01T10:00:00.000Z",
      type: "session_meta",
      payload: { id: "session-1", cwd: dir, model_provider: "openai", cli_version: "1.2.3" },
    },
    {
      timestamp: "2026-06-01T10:00:01.000Z",
      type: "turn_context",
      payload: { cwd: dir, model: "gpt-5.5" },
    },
    tokenCount("2026-06-01T10:00:02.000Z", {
      input_tokens: 100, cached_input_tokens: 20, output_tokens: 30,
      reasoning_output_tokens: 10, total_tokens: 160,
    }),
    {
      timestamp: "2026-06-02T10:00:01.000Z",
      type: "turn_context",
      payload: { cwd: dir, model: "gpt-5.6-terra" },
    },
    tokenCount("2026-06-02T10:00:02.000Z", {
      input_tokens: 170, cached_input_tokens: 30, output_tokens: 50,
      reasoning_output_tokens: 20, total_tokens: 270,
    }),
  ];
  await fs.writeFile(filePath, `${events.map(JSON.stringify).join("\n")}\n`, "utf8");

  try {
    const parsed = await parseCodexRolloutFile(filePath, {
      timeZoneContext: { timeZone: "UTC" },
    });
    assert.equal(parsed.sessionId, "session-1");
    assert.equal(parsed.cwd, dir);
    assert.equal(parsed.model, "gpt-5.6-terra");
    assert.equal(parsed.dailyTotals.length, 2);
    assert.equal(parsed.dailyModelTotals.length, 2);
    assert.equal(parsed.timedModelTotals.length, 2);
    assert.equal(parsed.timedModelTotals[1].timestamp, "2026-06-02T10:00:02.000Z");
    assert.equal(parsed.dailyModelTotals[0].model, "gpt-5.5");
    assert.equal(parsed.dailyModelTotals[1].model, "gpt-5.6-terra");
    assert.equal(parsed.dailyTotals[0].total_tokens, 130);
    assert.equal(parsed.dailyTotals[1].total_tokens, 90);

    const ranged = await parseCodexRolloutFile(filePath, {
      from: "2026-06-02",
      to: "2026-06-02",
      timeZoneContext: { timeZone: "UTC" },
    });
    assert.equal(ranged.sessionId, "session-1");
    assert.equal(ranged.cwd, dir);
    assert.equal(ranged.model, "gpt-5.6-terra");
    // Existing upstream range semantics count the first in-range cumulative
    // counter. The app's period views use dailyTotals from the all-time parse,
    // so they still report the precise 90-token delta for this day.
    assert.equal(ranged.totals.total_tokens, 220);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("workspace snapshot groups sessions by project and applies a date range", () => {
  const projectPath = path.resolve("D:/demo/example-project");
  const sessions = [{
    filePath: path.join(projectPath, "rollout.jsonl"),
    sessionId: "abc-123",
    cwd: projectPath,
    model: "gpt-5.5",
    version: "1.0.0",
    startedAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-02T00:00:00.000Z",
    turnCount: 2,
    totals: { input_tokens: 150, cached_input_tokens: 30, cache_creation_input_tokens: 0, output_tokens: 40, reasoning_output_tokens: 10, total_tokens: 230 },
    dailyTotals: [
      { day: "2026-06-01", input_tokens: 100, cached_input_tokens: 20, cache_creation_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 5, total_tokens: 145 },
      { day: "2026-06-02", input_tokens: 50, cached_input_tokens: 10, cache_creation_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 5, total_tokens: 85 },
    ],
    skills: [{ name: "frontend-design", calls: 2, totals: { input_tokens: 100, cached_input_tokens: 20, cache_creation_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 5, total_tokens: 145 } }],
  }];
  const titles = new Map([["abc-123", "优化用量界面"]]);

  const result = buildSnapshot(sessions, { from: "2026-06-02", to: "2026-06-02", titles });
  assert.equal(result.projectCount, 1);
  assert.equal(result.sessionCount, 1);
  assert.equal(result.totals.total_tokens, 85);
  assert.equal(result.projects[0].name, "example-project");
  assert.equal(result.projects[0].sessions[0].title, "优化用量界面");
  assert.equal(result.daily[0].day, "2026-06-02");
  assert.equal(result.skills[0].totals.total_tokens, 54);
});

test("cost estimates use the session model and keep quota-cycle ranges separate", () => {
  assert.equal(resolveModelPrice("gpt-5.6-terra").model, "gpt-5.6-terra");
  assert.equal(resolveModelPrice("gpt-5.6-sol").model, "gpt-5.6-sol");
  const estimate = estimateUsageCost({
    input_tokens: 100_000,
    cached_input_tokens: 200_000,
    cache_creation_input_tokens: 0,
    output_tokens: 10_000,
  }, "gpt-5.6-terra");
  assert.equal(estimate.totalUsd, 0.45);

  const sessions = [{
    model: "gpt-5.6-terra",
    timedModelTotals: [
      { timestamp: "2026-07-20T12:00:00.000Z", model: "gpt-5.6-terra", input_tokens: 100_000, cached_input_tokens: 200_000, output_tokens: 10_000 },
      { timestamp: "2026-07-27T11:59:00.000Z", model: "gpt-5.6-terra", input_tokens: 50_000, cached_input_tokens: 0, output_tokens: 5_000 },
      { timestamp: "2026-07-27T12:01:00.000Z", model: "gpt-5.6-terra", input_tokens: 150_000, cached_input_tokens: 0, output_tokens: 15_000 },
    ],
    dailyTotals: [
      { day: "2026-07-20", input_tokens: 100_000, cached_input_tokens: 200_000, output_tokens: 10_000 },
      { day: "2026-07-27", input_tokens: 200_000, cached_input_tokens: 0, output_tokens: 20_000 },
    ],
  }, {
    model: "unknown-preview",
    dailyTotals: [
      { day: "2026-07-27", input_tokens: 5_000, output_tokens: 1_000 },
    ],
  }];
  const result = buildCostSummary(sessions, {
    now: "2026-07-28T12:00:00.000Z",
    timeZone: "UTC",
    sevenDay: { resetAt: "2026-08-03T12:00:00.000Z", windowMinutes: 10080, usedPercent: 25 },
  });
  assert.equal(result.sevenDays.totalUsd, 0.8);
  assert.equal(result.thirtyDays.totalUsd, 1.25);
  assert.equal(result.quotaCycle.from, "2026-07-27T12:00:00.000Z");
  assert.equal(result.quotaCycle.totalUsd, 0.6);
  assert.equal(result.quotaCycle.approximateStartDay, false);
  assert.equal(result.weeklyEquivalent.totalUsd, 2.4);
  assert.ok(result.weeklyEquivalent.lowerUsd < 2.4);
  assert.ok(result.weeklyEquivalent.upperUsd > 2.4);
});

test("quota history keeps the previous cycle estimate and exact completed spend", async () => {
  assert.equal(normalizeRecord({
    resetAt: "2026-08-04T08:00:00.000Z",
    estimatedTotalUsd: null,
    lowerUsd: null,
    upperUsd: null,
  }).estimatedTotalUsd, null);
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "codex-quota-history-"));
  const historyPath = path.join(home, "quota-history.json");
  try {
    const history = new QuotaHistoryStore({ quotaHistoryPath: historyPath });
    history.record({
      generatedAt: "2026-08-03T12:00:00.000Z",
      quotaCycle: {
        from: "2026-07-28T08:00:00.000Z",
        resetAt: "2026-08-04T08:00:00.000Z",
        totalUsd: 30,
        approximateStartDay: false,
      },
      weeklyEquivalent: { totalUsd: 120, lowerUsd: 118, upperUsd: 122 },
    }, { usedPercent: 25 });

    const snapshot = history.record({
      generatedAt: "2026-08-04T08:10:00.000Z",
      quotaCycle: {
        from: "2026-08-04T08:00:00.000Z",
        resetAt: "2026-08-11T08:00:00.000Z",
        totalUsd: 0,
        approximateStartDay: false,
      },
      previousQuotaCycle: {
        from: "2026-07-28T08:00:00.000Z",
        resetAt: "2026-08-04T08:00:00.000Z",
        totalUsd: 31.5,
        approximateStartDay: false,
      },
      weeklyEquivalent: null,
    }, { usedPercent: 0 });

    assert.equal(snapshot.current.spentUsd, 0);
    assert.equal(snapshot.previous.spentUsd, 31.5);
    assert.equal(snapshot.previous.estimatedTotalUsd, 120);
    assert.equal(snapshot.referenceTotalUsd, 120);

    const restored = new QuotaHistoryStore({ quotaHistoryPath: historyPath });
    assert.equal(restored.snapshot("2026-08-11T08:00:00.000Z").previous.estimatedTotalUsd, 120);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});

test("ECB cross-rate derives USD/CNY and falls back to the last cached value", async () => {
  const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-meter-fx-"));
  const cachePath = path.join(cacheDir, "exchange-rate.json");
  const parsed = parseEcbRates(`
    <Cube time='2026-07-27'>
      <Cube currency='USD' rate='1.1389'/>
      <Cube currency='CNY' rate='7.7059'/>
    </Cube>`);
  assert.equal(parsed.asOf, "2026-07-27");
  assert.equal(parsed.rate, 6.76609);

  const reader = new ExchangeRateReader({
    cachePath,
    now: () => 1000,
    fetchText: async () => `
      <Cube time='2026-07-27'>
        <Cube currency='USD' rate='1.1389'/>
        <Cube currency='CNY' rate='7.7059'/>
      </Cube>`,
  });
  assert.equal((await reader.read()).rate, 6.76609);

  const offline = new ExchangeRateReader({
    cachePath,
    now: () => 1000 + 25 * 60 * 60 * 1000,
    fetchText: async () => { throw new Error("offline"); },
  });
  const fallback = await offline.read();
  assert.equal(fallback.rate, 6.76609);
  assert.equal(fallback.stale, true);
});

test("skill inference supports Windows shell_command and context tool paths", () => {
  const names = extractSkillNamesFromFunctionCall({
    type: "function_call",
    name: "shell_command",
    arguments: JSON.stringify({
      command: "Get-Content C:\\Users\\demo\\.codex\\skills\\frontend-design\\SKILL.md; Get-Content D:/demo/.agents/skills/docx/SKILL.md",
    }),
  });
  assert.deepEqual(names, ["frontend-design", "docx"]);
});

test("workspace store recovers from a corrupt cache and rewrites it atomically", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "codex-usage-cache-"));
  const codexDir = path.join(home, ".codex", "sessions");
  const cachePath = path.join(home, ".codex-usage-tracker", "workspace-cache.json");
  await fs.mkdir(codexDir, { recursive: true });
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, "{not-json", "utf8");

  try {
    const store = new WorkspaceUsageStore({
      home,
      codexDir,
      cachePath,
      sessionIndexPath: path.join(home, ".codex", "session_index.jsonl"),
      timeZone: "UTC",
    });
    assert.equal(store.status, "idle");
    await store.startScan(false);
    assert.equal(store.status, "ready");
    const cache = JSON.parse(await fs.readFile(cachePath, "utf8"));
    assert.equal(cache.schema, 6);
    assert.deepEqual(cache.sessions, []);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});

test("rate-limit windows are classified by duration instead of primary/secondary order", () => {
  const reversed = mapCodexRateLimits({
    primary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1_800_000_000 },
    secondary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1_700_000_000 },
    planType: "plus",
  });
  assert.equal(reversed.fiveHour.windowMinutes, 300);
  assert.equal(reversed.fiveHour.remainingPercent, 75);
  assert.equal(reversed.sevenDay.windowMinutes, 10080);
  assert.equal(reversed.sevenDay.remainingPercent, 60);

  const rpcOnlyWeekly = mapCodexRateLimits({
    primary: { usedPercent: 71, windowDurationMins: 10080, resetsAt: 1_800_000_000 },
    secondary: null,
  });
  const sessionFallback = mapCodexRateLimits({
    primary: { used_percent: 10, window_minutes: 300, resets_at: 1_700_000_000 },
    secondary: { used_percent: 20, window_minutes: 10080, resets_at: 1_800_000_000 },
  });
  const merged = mergeLimits(rpcOnlyWeekly, sessionFallback);
  assert.equal(merged.fiveHour.windowMinutes, 300);
  assert.equal(merged.sevenDay.usedPercent, 71);
});

test("expired rollout rate limits are not shown as current quota", () => {
  const now = Date.parse("2026-07-17T12:00:00.000Z");
  const expired = { resetAt: "2026-07-17T11:59:59.000Z", windowMinutes: 300 };
  const future = { resetAt: "2026-07-18T12:00:00.000Z", windowMinutes: 10080 };
  const recentWithoutReset = { resetAt: null, windowMinutes: 300 };

  assert.equal(usableFallbackWindow(expired, "2026-07-17T11:58:00.000Z", now), null);
  assert.equal(usableFallbackWindow(future, "2026-07-17T11:58:00.000Z", now), future);
  assert.equal(
    usableFallbackWindow(recentWithoutReset, "2026-07-17T11:50:01.000Z", now),
    recentWithoutReset,
  );
  assert.equal(usableFallbackWindow(recentWithoutReset, "2026-07-17T11:40:00.000Z", now), null);
  assert.equal(usableFallbackWindow(future, "2026-07-17T11:40:00.000Z", now), null);
});

test("transient RPC failures keep the last trusted quota instead of jumping to an older session value", async () => {
  let now = Date.parse("2026-07-18T12:00:00.000Z");
  let requestCount = 0;
  const live = mapCodexRateLimits({
    primary: { usedPercent: 32, windowDurationMins: 10080, resetsAt: 1_785_000_000 },
    planType: "plus",
  });
  const store = {
    recentRateLimits() {
      return [{
        observedAt: "2026-07-18T11:58:00.000Z",
        value: { primary: { used_percent: 29, window_minutes: 10080, resets_at: 1_785_000_000 } },
      }];
    },
  };
  const reader = new CodexRateLimitReader({
    store,
    now: () => now,
    fetchRateLimits: async () => ++requestCount === 1
      ? { limits: live }
      : { limits: {}, message: "timeout" },
  });

  const first = await reader.read(true);
  assert.equal(first.sevenDay.remainingPercent, 68);
  assert.equal(first.source, "codex-rpc");

  now += 10_000;
  const second = await reader.read(true);
  assert.equal(second.sevenDay.remainingPercent, 68);
  assert.equal(second.source, "cache");
  assert.equal(second.message, "timeout");
});

test("stale session quota is not presented as current when RPC is unavailable", async () => {
  const now = Date.parse("2026-07-18T12:00:00.000Z");
  const reader = new CodexRateLimitReader({
    now: () => now,
    store: {
      recentRateLimits() {
        return [{
          observedAt: "2026-07-18T11:30:00.000Z",
          value: { primary: { used_percent: 29, window_minutes: 10080, resets_at: 1_785_000_000 } },
        }];
      },
    },
    fetchRateLimits: async () => ({ limits: {}, message: "timeout" }),
  });

  const value = await reader.read(true);
  assert.equal(value.sevenDay, null);
  assert.equal(value.source, "unavailable");
});

test("Skill market parsers preserve leaderboard metrics and accept only GitHub recommendations", () => {
  const allTimeHtml = `
    <a class="group grid leaderboard-row" href="/anthropics/skills/frontend-design">
      <span class="text-sm lg:text-base font-mono">2</span>
      <h3>frontend-design</h3><p>anthropics/skills</p>
      <svg aria-label="Weekly installs: 1,200, 2,500"></svg>
      <span class="font-mono text-sm text-foreground">674.2K</span>
    </a>`;
  const hotHtml = `
    <a class="group grid leaderboard-row" href="/vercel-labs/skills/find-skills">
      <span class="text-sm lg:text-base font-mono">1</span>
      <h3>find-skills</h3><p>vercel-labs/skills</p>
      <span class="font-mono text-sm text-foreground">1.3K</span>
      <span class="font-mono text-sm text-green-500">+277</span>
    </a>`;
  const officialHtml = `
    <a class="group grid official-row" href="/anthropics">
      <span class="font-semibold">anthropics</span><span class="font-mono text-sm">skills</span>
    </a>`;

  const allTime = parseSkillLeaderboard(allTimeHtml, "all-time");
  assert.equal(allTime[0].installs, 674_200);
  assert.equal(allTime[0].weeklyInstalls, 2_500);
  assert.match(allTime[0].installCommand, /-g -a codex -y$/);
  const hot = parseSkillLeaderboard(hotHtml, "hot");
  assert.equal(hot[0].hourlyInstalls, 1_300);
  assert.equal(hot[0].change, 277);
  assert.equal(parseCompactNumber("-1.2K"), -1_200);
  assert.equal(parseOfficialSources(officialHtml).has("anthropics/skills"), true);

  const recommendations = normalizeSkillsMpResponse({
    data: {
      skills: [
        {
          id: "safe",
          name: "codex-helper",
          description: "<b>Codex</b> helper",
          githubUrl: "https://github.com/example/skills/tree/main/codex-helper",
          skillUrl: "https://skillsmp.com/creators/example/skills/codex-helper",
          stars: 1234,
        },
        { id: "unsafe", name: "unsafe", githubUrl: "https://example.com/payload", stars: 9999 },
      ],
    },
  });
  assert.equal(recommendations.length, 1);
  assert.equal(recommendations[0].description, "Codex helper");
  assert.equal(recommendations[0].stars, 1234);
  assert.match(recommendations[0].installCommand, /^npx skills add https:\/\/github\.com\//);

  const everything = normalizeEverythingSkillResponse({
    lastSyncedAt: "2026-07-20",
    skills: [
      { id: "one", slug: "one", name: "One.skill", nameZh: "技能一", summaryZh: "中文精选", github: "https://github.com/example/one", stars: 20 },
      { id: "two", slug: "two", name: "Two.skill", github: "https://github.com/example/two", stars: 50 },
      { id: "gone", slug: "gone", name: "Gone.skill", github: "https://github.com/example/gone", stars: 999, githubStatus: 404 },
      { id: "unsafe", slug: "unsafe", name: "Unsafe.skill", github: "https://example.com/unsafe", stars: 1000 },
    ],
  });
  assert.equal(everything.total, 2);
  assert.equal(everything.syncedAt, "2026-07-20");
  assert.equal(everything.items[0].name, "Two.skill");
  assert.equal(everything.items[1].name, "技能一");
  assert.equal(everything.items[1].provider, "EverythingSkill");
  assert.match(everything.items[1].url, /^https:\/\/everythingskill\.net\/zh\/skills\//);
});

test("session resume, delete, limits and Skill search routes use injected local services", async () => {
  const calls = [];
  const session = {
    sessionId: "11111111-1111-4111-8111-111111111111",
    threadId: "11111111-1111-4111-8111-111111111111",
    cwd: os.tmpdir(),
  };
  const store = {
    status: "ready",
    startScan() {},
    snapshot() { return { status: "ready", totals: { total_tokens: 0 }, projects: [], daily: [], skills: [] }; },
    costSummary(options) {
      calls.push(["costs", options.from, options.sevenDay?.windowMinutes]);
      return { sevenDays: { totalUsd: 1.23 } };
    },
    findSession(id) { return id === session.sessionId ? { key: id, session } : null; },
    async deleteSession(id) { calls.push(["delete", id]); return { id, trashDir: "trash" }; },
  };
  const rateLimitReader = { async read(force) { calls.push(["limits", force]); return { fiveHour: { windowMinutes: 300 } }; } };
  const componentInventory = { read(force) { calls.push(["components", force]); return { counts: { plugins: 2, mcp: 1, skills: 3 } }; } };
  const exchangeRateReader = { async read(force) { calls.push(["exchange", force]); return { rate: 6.76609, asOf: "2026-07-27" }; } };
  const quotaHistoryStore = { record(costs) { return { current: null, previous: null, records: [], echoed: costs.sevenDays.totalUsd }; } };
  const { server } = createCodexUsageServer({
    store,
    rateLimitReader,
    exchangeRateReader,
    quotaHistoryStore,
    componentInventory,
    async resumeSession(value) { calls.push(["resume", value.sessionId]); },
    async searchSkills(query) { calls.push(["skills", query]); return [{ name: "frontend-design" }]; },
    async getSkillFeed(force) { calls.push(["skill-feed", force]); return { hot: [{ name: "find-skills" }] }; },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/limits?refresh=1`)).status, 200);
    const costs = await fetch(`${base}/api/costs?from=2026-07-01`).then((response) => response.json());
    assert.equal(costs.costs.sevenDays.totalUsd, 1.23);
    assert.equal(costs.exchangeRate.rate, 6.76609);
    assert.equal(costs.quotaHistory.echoed, 1.23);
    const components = await fetch(`${base}/api/components?refresh=1`).then((response) => response.json());
    assert.equal(components.counts.skills, 3);
    assert.equal((await fetch(`${base}/api/sessions/${session.sessionId}/resume`, { method: "POST" })).status, 200);
    assert.equal((await fetch(`${base}/api/sessions/${session.sessionId}`, { method: "DELETE" })).status, 200);
    const market = await fetch(`${base}/api/skills/search?q=frontend`).then((response) => response.json());
    assert.equal(market.items[0].name, "frontend-design");
    const feed = await fetch(`${base}/api/skills/feed?refresh=1`).then((response) => response.json());
    assert.equal(feed.hot[0].name, "find-skills");
    assert.deepEqual(calls, [
      ["limits", true],
      ["limits", false],
      ["exchange", false],
      ["costs", "2026-07-01", undefined],
      ["components", true],
      ["resume", session.sessionId],
      ["delete", session.sessionId],
      ["skills", "frontend"],
      ["skill-feed", true],
    ]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("component inventory matches Codex plugin, MCP and direct Skill configuration", async () => {
  const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-components-"));
  const pluginRoot = path.join(codexHome, "plugins", "cache", "example-source", "design-kit", "1.2.3");
  await fs.mkdir(path.join(codexHome, "skills", "local-skill"), { recursive: true });
  await fs.mkdir(path.join(pluginRoot, ".codex-plugin"), { recursive: true });
  await fs.mkdir(path.join(pluginRoot, "skills", "plugin-skill"), { recursive: true });
  await fs.writeFile(path.join(codexHome, "config.toml"), `
[plugins."design-kit@example-source"]
enabled = true
[plugins."missing@example-source"]
enabled = false
[mcp_servers.context-mode]
command = "node"
[mcp_servers.context-mode.env]
TOKEN = "not-a-server"
[mcp_servers."remote-docs"]
url = "https://docs.example.test/mcp?token=secret"
`);
  await fs.writeFile(path.join(codexHome, "skills", "local-skill", "SKILL.md"), `---\nname: local-skill\ndescription: Local helper\n---\n`);
  await fs.writeFile(path.join(pluginRoot, "skills", "plugin-skill", "SKILL.md"), `---\nname: plugin-skill\ndescription: Plugin helper\n---\n`);
  await fs.writeFile(path.join(pluginRoot, ".codex-plugin", "plugin.json"), JSON.stringify({
    name: "design-kit",
    version: "1.2.3",
    description: "Design tools",
    skills: "./skills/",
    mcpServers: "./mcp.json",
    interface: { displayName: "Design Kit", shortDescription: "Design workflows" },
  }));

  const parsed = parseConfig(await fs.readFile(path.join(codexHome, "config.toml"), "utf8"));
  assert.equal(parsed.mcpServers.length, 2);
  const inventory = scanCodexComponents({ codexHome });
  assert.deepEqual(inventory.counts, { plugins: 2, mcp: 2, skills: 1 });
  assert.equal(inventory.plugins[0].displayName, "Design Kit");
  assert.equal(inventory.plugins[0].skillCount, 1);
  assert.equal(inventory.plugins[0].hasMcp, true);
  assert.equal(inventory.plugins[1].enabled, false);
  assert.equal(inventory.mcpServers[0].name, "context-mode");
  assert.equal(inventory.mcpServers[1].detail, "https://docs.example.test");
  assert.equal(JSON.stringify(inventory).includes("secret"), false);
  assert.equal(inventory.skills[0].description, "Local helper");
});

test("local server forwards date ranges and refresh requests to the store", async () => {
  const refreshCalls = [];
  const store = {
    status: "ready",
    startScan(force) { refreshCalls.push(force); },
    snapshot(options) {
      return {
        status: "ready",
        period: options,
        totals: { total_tokens: 0 },
        projectCount: 0,
        sessionCount: 0,
        daily: [],
        projects: [],
        skills: [],
      };
    },
  };
  const { server } = createCodexUsageServer({ store });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  try {
    const usage = await fetch(`http://127.0.0.1:${port}/api/usage?from=2026-07-01&to=2026-07-16`).then((response) => response.json());
    assert.deepEqual(usage.period, { from: "2026-07-01", to: "2026-07-16" });
    const refresh = await fetch(`http://127.0.0.1:${port}/api/refresh?full=1`, { method: "POST" });
    assert.equal(refresh.status, 202);
    const waitedRefresh = await fetch(`http://127.0.0.1:${port}/api/refresh?wait=1`, { method: "POST" });
    assert.equal(waitedRefresh.status, 200);
    assert.deepEqual(refreshCalls, [true, false]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
