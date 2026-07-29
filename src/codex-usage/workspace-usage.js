"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  listCodexSessionFiles,
  parseCodexRolloutFile,
} = require("../lib/codex-rollout-parser");
const { buildCostSummary } = require("./codex-cost");

const CACHE_SCHEMA_VERSION = 6;
const COMPATIBLE_CACHE_SCHEMAS = new Set([CACHE_SCHEMA_VERSION]);
const TOKEN_FIELDS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
];

function emptyTotals() {
  return {
    input_tokens: 0,
    cached_input_tokens: 0,
    cache_creation_input_tokens: 0,
    output_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: 0,
  };
}

function addTotals(target, value) {
  if (!value) return target;
  for (const key of TOKEN_FIELDS) {
    target[key] += Number(value[key] || 0);
  }
  return target;
}

function normalizePath(value) {
  if (!value || typeof value !== "string") return "";
  return path.resolve(value);
}

function pathKey(value) {
  const normalized = normalizePath(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function rolloutIdFromPath(filePath) {
  const base = path.basename(String(filePath || ""), ".jsonl");
  const match = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  return match?.[1] || base;
}

function compactParsedSession(parsed, stat) {
  return {
    filePath: parsed.filePath,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    sessionId: rolloutIdFromPath(parsed.filePath),
    threadId: parsed.sessionId || "",
    cwd: normalizePath(parsed.cwd),
    model: parsed.model || "unknown",
    version: parsed.version || null,
    startedAt: parsed.startedAt || null,
    updatedAt: parsed.updatedAt || stat.mtime.toISOString(),
    rateLimits: parsed.rateLimits || null,
    turnCount: Number(parsed.turnCount || 0),
    totals: parsed.totals || emptyTotals(),
    dailyTotals: Array.isArray(parsed.dailyTotals) ? parsed.dailyTotals : [],
    dailyModelTotals: Array.isArray(parsed.dailyModelTotals) ? parsed.dailyModelTotals : [],
    timedModelTotals: Array.isArray(parsed.timedModelTotals) ? parsed.timedModelTotals : [],
    skills: Array.isArray(parsed.skillsBreakdown?.skill_rows)
      ? parsed.skillsBreakdown.skill_rows.map((row) => ({
          name: row.name,
          calls: Number(row.calls || 0),
          totals: row.totals || emptyTotals(),
        }))
      : [],
  };
}

function readRawLines(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

async function writeLinesAtomically(filePath, lines) {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  const body = lines.length ? `${lines.join("\n")}\n` : "";
  await fs.promises.writeFile(tempPath, body, "utf8");
  await fs.promises.rename(tempPath, filePath);
}

function readJsonLines(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function readSessionTitles(indexPath) {
  const titles = new Map();
  for (const row of readJsonLines(indexPath)) {
    const id = String(row.id || "").trim();
    const title = String(row.thread_name || "").trim();
    if (id && title) titles.set(id, title);
  }
  return titles;
}

function readCache(cachePath, timeZone) {
  try {
    const value = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    if (!COMPATIBLE_CACHE_SCHEMAS.has(value.schema) || value.timeZone !== timeZone) return new Map();
    return new Map((value.sessions || []).map((row) => [pathKey(row.filePath), row]));
  } catch {
    return new Map();
  }
}

async function writeCache(cachePath, timeZone, sessions) {
  const dir = path.dirname(cachePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tempPath = `${cachePath}.${process.pid}.tmp`;
  const payload = {
    schema: CACHE_SCHEMA_VERSION,
    timeZone,
    updatedAt: new Date().toISOString(),
    sessions: Array.from(sessions.values()),
  };
  await fs.promises.writeFile(tempPath, JSON.stringify(payload), "utf8");
  await fs.promises.rename(tempPath, cachePath);
}

function findProjectRoot(cwd, memo) {
  const normalized = normalizePath(cwd);
  if (!normalized) return "";
  const key = pathKey(normalized);
  if (memo.has(key)) return memo.get(key);

  let current = normalized;
  while (current && path.dirname(current) !== current) {
    if (fs.existsSync(path.join(current, ".git"))) {
      memo.set(key, current);
      return current;
    }
    current = path.dirname(current);
  }

  memo.set(key, normalized);
  return normalized;
}

function totalsForPeriod(session, from, to) {
  if (!from && !to) return { ...session.totals };
  const totals = emptyTotals();
  for (const row of session.dailyTotals || []) {
    if (from && row.day < from) continue;
    if (to && row.day > to) continue;
    addTotals(totals, row);
  }
  return totals;
}

function basenameOrPath(value) {
  if (!value) return "未知目录";
  return path.basename(value) || value;
}

function buildSnapshot(sessions, options = {}) {
  const from = String(options.from || "").slice(0, 10);
  const to = String(options.to || "").slice(0, 10);
  const titles = options.titles || new Map();
  const roots = new Map();
  const skillMap = new Map();
  const dailyMap = new Map();
  const grand = emptyTotals();

  for (const session of sessions) {
    const totals = totalsForPeriod(session, from, to);
    if (totals.total_tokens <= 0) continue;

    for (const row of session.dailyTotals || []) {
      if (from && row.day < from) continue;
      if (to && row.day > to) continue;
      if (!dailyMap.has(row.day)) dailyMap.set(row.day, { day: row.day, ...emptyTotals() });
      addTotals(dailyMap.get(row.day), row);
    }

    // Codex records the actual working directory for every session. Use that
    // exact directory as the project boundary so nested projects are not folded
    // into a broad ancestor Git repository such as D:\\demo.
    const projectPath = normalizePath(session.cwd);
    const rootKey = pathKey(projectPath) || "__unknown__";
    if (!roots.has(rootKey)) {
      roots.set(rootKey, {
        id: rootKey,
        name: basenameOrPath(projectPath),
        path: projectPath || "未知目录",
        totals: emptyTotals(),
        sessions: [],
      });
    }

    const project = roots.get(rootKey);
    addTotals(project.totals, totals);
    addTotals(grand, totals);

    const allTimeTotal = Number(session.totals?.total_tokens || 0);
    const selectedRatio = allTimeTotal > 0 ? totals.total_tokens / allTimeTotal : 0;
    for (const skill of session.skills || []) {
      if (!skillMap.has(skill.name)) {
        skillMap.set(skill.name, { name: skill.name, calls: 0, totals: emptyTotals() });
      }
      const target = skillMap.get(skill.name);
      target.calls += Number(skill.calls || 0) * selectedRatio;
      for (const key of TOKEN_FIELDS) {
        target.totals[key] += Number(skill.totals?.[key] || 0) * selectedRatio;
      }
    }

    project.sessions.push({
      id: session.sessionId || path.basename(session.filePath, ".jsonl"),
      resumeId: session.threadId || session.sessionId || "",
      title: titles.get(session.threadId) || titles.get(session.sessionId) || session.threadId || session.sessionId || "未命名会话",
      cwd: session.cwd || "未知目录",
      model: session.model,
      version: session.version,
      startedAt: session.startedAt,
      updatedAt: session.updatedAt,
      turnCount: session.turnCount,
      totals,
      allTimeTotal,
      skills: session.skills || [],
    });
  }

  const projects = Array.from(roots.values())
    .map((project) => ({
      ...project,
      sessions: project.sessions.sort((a, b) =>
        String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))),
    }))
    .sort((a, b) => b.totals.total_tokens - a.totals.total_tokens);

  const skills = Array.from(skillMap.values())
    .map((skill) => ({
      ...skill,
      calls: Math.round(skill.calls * 10) / 10,
      totals: Object.fromEntries(Object.entries(skill.totals).map(([key, value]) => [key, Math.round(value)])),
    }))
    .sort((a, b) => b.totals.total_tokens - a.totals.total_tokens);

  return {
    period: { from: from || null, to: to || null },
    totals: grand,
    projectCount: projects.length,
    sessionCount: projects.reduce((sum, project) => sum + project.sessions.length, 0),
    daily: Array.from(dailyMap.values()).sort((a, b) => a.day.localeCompare(b.day)),
    projects,
    skills,
    note: "Skill token 为按调用轮次估算值；项目、会话和总 token 来自 Codex rollout 原始计数。",
  };
}

class WorkspaceUsageStore {
  constructor(options = {}) {
    const home = options.home || os.homedir();
    this.codexDir = options.codexDir || path.join(home, ".codex", "sessions");
    this.sessionIndexPath = options.sessionIndexPath || path.join(home, ".codex", "session_index.jsonl");
    this.cachePath = options.cachePath || path.join(home, ".codex-meter", "workspace-cache.json");
    if (!options.cachePath && !fs.existsSync(this.cachePath)) {
      const legacyCachePath = path.join(home, ".codex-usage-tracker", "workspace-cache.json");
      if (fs.existsSync(legacyCachePath)) {
        fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
        fs.copyFileSync(legacyCachePath, this.cachePath);
      }
    }
    this.timeZone = options.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    this.cache = readCache(this.cachePath, this.timeZone);
    this.titles = new Map();
    this.titleIndexMtimeMs = -1;
    this.status = this.cache.size ? "ready" : "idle";
    this.progress = { scanned: 0, total: 0 };
    this.lastScanAt = null;
    this.error = null;
    this.scanPromise = null;
  }

  startScan(force = false) {
    if (this.scanPromise) return this.scanPromise;
    this.scanPromise = this.scan(force)
      .catch((error) => {
        this.status = this.cache.size ? "ready" : "error";
        this.error = error?.message || String(error);
      })
      .finally(() => { this.scanPromise = null; });
    return this.scanPromise;
  }

  async scan(force = false) {
    this.status = "scanning";
    this.error = null;
    const files = await listCodexSessionFiles(this.codexDir);
    this.progress = { scanned: 0, total: files.length };
    const liveKeys = new Set();
    let changedSinceCheckpoint = 0;
    let lastCheckpointAt = Date.now();

    for (const filePath of files) {
      const stat = await fs.promises.stat(filePath);
      const key = pathKey(filePath);
      liveKeys.add(key);
      const cached = this.cache.get(key);
      const unchanged = cached
        && cached.size === stat.size
        && Math.trunc(cached.mtimeMs) === Math.trunc(stat.mtimeMs);

      if (force || !unchanged) {
        const parsed = await parseCodexRolloutFile(filePath, {
          timeZoneContext: { timeZone: this.timeZone },
        });
        this.cache.set(key, compactParsedSession(parsed, stat));
        changedSinceCheckpoint += 1;
        if (changedSinceCheckpoint >= 25 && Date.now() - lastCheckpointAt >= 1_000) {
          await writeCache(this.cachePath, this.timeZone, this.cache);
          changedSinceCheckpoint = 0;
          lastCheckpointAt = Date.now();
        }
      }
      this.progress.scanned += 1;
    }

    for (const key of Array.from(this.cache.keys())) {
      if (!liveKeys.has(key)) this.cache.delete(key);
    }
    await writeCache(this.cachePath, this.timeZone, this.cache);
    this.lastScanAt = new Date().toISOString();
    this.status = "ready";
  }

  snapshot(options = {}) {
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(this.sessionIndexPath).mtimeMs; } catch { }
    if (mtimeMs !== this.titleIndexMtimeMs) {
      this.titles = readSessionTitles(this.sessionIndexPath);
      this.titleIndexMtimeMs = mtimeMs;
    }
    return {
      status: this.status,
      progress: this.progress,
      lastScanAt: this.lastScanAt,
      error: this.error,
      ...buildSnapshot(Array.from(this.cache.values()), { ...options, titles: this.titles }),
    };
  }

  costSummary(options = {}) {
    return buildCostSummary(Array.from(this.cache.values()), {
      ...options,
      timeZone: this.timeZone,
    });
  }

  latestRateLimits() {
    return this.recentRateLimits()[0] || null;
  }

  recentRateLimits() {
    return Array.from(this.cache.values())
      .map((session) => session.rateLimits)
      .filter((value) => value?.value)
      .sort((a, b) => String(b.observedAt || "").localeCompare(String(a.observedAt || "")));
  }

  findSession(sessionId) {
    const id = String(sessionId || "").toLowerCase();
    for (const [key, session] of this.cache.entries()) {
      if ([session.sessionId, session.threadId].some((value) => String(value || "").toLowerCase() === id)) {
        return { key, session };
      }
    }
    return null;
  }

  async deleteSession(sessionId) {
    const found = this.findSession(sessionId);
    if (!found) throw new Error("找不到该会话");

    const session = found.session;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const trashDir = path.join(path.dirname(this.cachePath), "trash", `${stamp}-${session.sessionId}`);
    await fs.promises.mkdir(trashDir, { recursive: true });
    await fs.promises.rename(session.filePath, path.join(trashDir, path.basename(session.filePath)));

    const removedIndexRows = [];
    const keptIndexRows = [];
    for (const line of readRawLines(this.sessionIndexPath)) {
      try {
        const rowId = String(JSON.parse(line).id || "").toLowerCase();
        if ([session.sessionId, session.threadId].some((value) => String(value || "").toLowerCase() === rowId)) {
          removedIndexRows.push(line);
          continue;
        }
      } catch { }
      keptIndexRows.push(line);
    }
    if (removedIndexRows.length) {
      await fs.promises.writeFile(path.join(trashDir, "session-index-rows.jsonl"), `${removedIndexRows.join("\n")}\n`, "utf8");
      await writeLinesAtomically(this.sessionIndexPath, keptIndexRows);
      this.titleIndexMtimeMs = -1;
    }

    this.cache.delete(found.key);
    await writeCache(this.cachePath, this.timeZone, this.cache);
    return { id: session.threadId || session.sessionId, trashDir };
  }
}

module.exports = {
  WorkspaceUsageStore,
  addTotals,
  buildSnapshot,
  emptyTotals,
  findProjectRoot,
  readSessionTitles,
  totalsForPeriod,
};
