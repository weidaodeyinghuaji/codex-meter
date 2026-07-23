"use strict";

const SKILLS_SH_BASE = "https://skills.sh";
const SKILLS_MP_SEARCH = "https://skillsmp.com/api/v1/skills/search";
const USER_AGENT = "Codex-Meter/1.5";
const FEED_CACHE_MS = 5 * 60_000;
const GITHUB_CACHE_MS = 60 * 60_000;
const SEARCH_CACHE_MS = 60_000;
const MAX_FEED_ITEMS = 12;

function plainText(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseCompactNumber(value) {
  const match = plainText(value).replace(/,/g, "").match(/^([+-]?[\d.]+)\s*([KMB])?$/i);
  if (!match) return 0;
  const multiplier = { K: 1e3, M: 1e6, B: 1e9 }[String(match[2] || "").toUpperCase()] || 1;
  return Math.round(Number(match[1]) * multiplier);
}

function quoteArgument(value) {
  const text = String(value || "");
  return /^[a-z0-9._:/?=&%-]+$/i.test(text) ? text : `"${text.replace(/"/g, "\\\"")}"`;
}

function installTarget(source) {
  return source.includes("/") ? `https://github.com/${source}` : `https://${source}`;
}

function installCommand(source, skillId) {
  return `npx skills add ${quoteArgument(installTarget(source))} --skill ${quoteArgument(skillId)} -g -a codex -y`;
}

function metricValues(html) {
  const values = [];
  for (const match of String(html || "").matchAll(/<span\b([^>]*)>([\s\S]*?)<\/span>/gi)) {
    const className = match[1].match(/\bclass="([^"]+)"/i)?.[1] || "";
    if (!className.includes("font-mono") || !className.includes("text-sm")) continue;
    if (!/(?:text-foreground|text-(?:red|green)-500)/.test(className)) continue;
    const value = plainText(match[2]);
    if (/^[+-]?[\d,.]+\s*[KMB]?$/i.test(value)) values.push(value);
  }
  return values;
}

function parseSkillLeaderboard(html, view = "all-time") {
  const rows = [];
  const seen = new Set();
  for (const match of String(html || "").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attributes = match[1];
    const body = match[2];
    const className = attributes.match(/\bclass="([^"]+)"/i)?.[1] || "";
    const href = plainText(attributes.match(/\bhref="([^"]+)"/i)?.[1] || "");
    if (!className.includes("group") || !className.includes("grid") || !href.startsWith("/")) continue;

    const name = plainText(body.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1]);
    const source = plainText(body.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1]);
    const rank = Number(plainText(body.match(/<span\b[^>]*>(\d+)<\/span>/i)?.[1]) || 0);
    if (!name || !source || !rank) continue;

    const id = href.replace(/^\/+/, "");
    if (seen.has(id)) continue;
    seen.add(id);

    const metrics = metricValues(body);
    const weeklyLabel = body.match(/aria-label="Weekly installs:\s*([^"]+)"/i)?.[1] || "";
    const weeklyHistory = weeklyLabel
      ? weeklyLabel.split(/,\s+/).map((value) => Number(value.replace(/,/g, "")) || 0)
      : [];
    const primaryMetric = parseCompactNumber(metrics[0]);
    rows.push({
      id,
      name,
      skillId: name,
      source,
      rank,
      installs: view === "all-time" ? primaryMetric : 0,
      periodInstalls: view === "trending" ? primaryMetric : 0,
      hourlyInstalls: view === "hot" ? primaryMetric : 0,
      change: view === "hot" ? parseCompactNumber(metrics[1]) : 0,
      weeklyHistory,
      weeklyInstalls: weeklyHistory.at(-1) || 0,
      provider: "skills.sh",
      url: `${SKILLS_SH_BASE}${href}`,
      installCommand: installCommand(source, name),
    });
  }
  return rows;
}

function parseOfficialSources(html) {
  const sources = new Set();
  for (const match of String(html || "").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attributes = match[1];
    const className = attributes.match(/\bclass="([^"]+)"/i)?.[1] || "";
    const href = plainText(attributes.match(/\bhref="([^"]+)"/i)?.[1] || "");
    if (!className.includes("group") || !className.includes("grid")) continue;
    if (href.split("/").filter(Boolean).length !== 1) continue;
    const spans = [...match[2].matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)]
      .map((item) => plainText(item[1]))
      .filter(Boolean);
    if (spans.length >= 2) sources.add(`${spans[0]}/${spans[1]}`);
  }
  return sources;
}

function safeGithubUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") return "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function normalizeSkillsMpResponse(payload) {
  const skills = Array.isArray(payload?.data?.skills) ? payload.data.skills : [];
  return skills.map((skill) => {
    const githubUrl = safeGithubUrl(skill.githubUrl);
    if (!githubUrl) return null;
    const pathParts = new URL(githubUrl).pathname.split("/").filter(Boolean);
    const source = pathParts.slice(0, 2).join("/");
    const name = plainText(skill.name);
    if (!source || !name) return null;
    return {
      id: String(skill.id || `${source}/${name}`),
      name,
      skillId: name,
      source,
      description: plainText(skill.description),
      stars: Math.max(0, Number(skill.stars || 0)),
      provider: "SkillsMP",
      url: String(skill.skillUrl || githubUrl),
      githubUrl,
      installCommand: `npx skills add ${quoteArgument(githubUrl)} -g -a codex -y`,
    };
  }).filter(Boolean);
}

function createSkillMarketService(options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const now = options.now || Date.now;
  const searchCache = new Map();
  let feedCache = null;
  let githubCache = null;

  async function request(url, type = "text") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetchImpl(url, {
        headers: { Accept: type === "json" ? "application/json" : "text/html", "User-Agent": USER_AGENT },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`${new URL(url).hostname} HTTP ${response.status}`);
      return type === "json" ? response.json() : response.text();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function search(query) {
    const normalized = String(query || "").trim();
    if (normalized.length < 2) return [];
    const key = normalized.toLocaleLowerCase("en-US");
    const cached = searchCache.get(key);
    if (cached && now() - cached.at < SEARCH_CACHE_MS) return cached.items;
    const payload = await request(`${SKILLS_SH_BASE}/api/search?q=${encodeURIComponent(normalized)}`, "json");
    const items = (payload.skills || []).slice(0, 30).map((skill) => {
      const source = String(skill.source || "");
      const name = String(skill.skillId || skill.name || "");
      return {
        id: String(skill.id || `${source}/${name}`),
        name: String(skill.name || name),
        skillId: name,
        source,
        installs: Number(skill.installs || 0),
        provider: "skills.sh",
        url: `${SKILLS_SH_BASE}/${source}/${name}`,
        installCommand: installCommand(source, name),
      };
    });
    if (searchCache.size >= 100) searchCache.delete(searchCache.keys().next().value);
    searchCache.set(key, { at: now(), items });
    return items;
  }

  async function githubRecommendations() {
    if (githubCache && now() - githubCache.at < GITHUB_CACHE_MS) return githubCache.items;
    try {
      const url = `${SKILLS_MP_SEARCH}?q=codex&limit=${MAX_FEED_ITEMS}&sortBy=stars`;
      const items = normalizeSkillsMpResponse(await request(url, "json"));
      githubCache = { at: now(), items };
      return items;
    } catch (error) {
      if (githubCache) return githubCache.items;
      throw error;
    }
  }

  async function feed(force = false) {
    if (!force && feedCache && now() - feedCache.at < FEED_CACHE_MS) return feedCache.value;

    const previous = feedCache?.value;
    const requests = await Promise.allSettled([
      request(`${SKILLS_SH_BASE}/`),
      request(`${SKILLS_SH_BASE}/trending`),
      request(`${SKILLS_SH_BASE}/hot`),
      request(`${SKILLS_SH_BASE}/official`),
      githubRecommendations(),
    ]);
    const names = ["总榜", "24 小时趋势", "实时热榜", "官方来源", "GitHub 推荐"];
    const errors = {};
    requests.forEach((result, index) => {
      if (result.status === "rejected") errors[names[index]] = result.reason?.message || "读取失败";
    });

    const allRows = requests[0].status === "fulfilled"
      ? parseSkillLeaderboard(requests[0].value, "all-time") : [];
    const officialSources = requests[3].status === "fulfilled"
      ? parseOfficialSources(requests[3].value) : null;
    const allTime = allRows.length ? allRows.slice(0, MAX_FEED_ITEMS) : previous?.allTime || [];
    const weekly = allRows.length
      ? allRows.filter((skill) => skill.weeklyInstalls > 0)
        .sort((left, right) => right.weeklyInstalls - left.weeklyInstalls)
        .slice(0, MAX_FEED_ITEMS)
      : previous?.weekly || [];
    const recommended = allRows.length && officialSources?.size
      ? allRows.filter((skill) => officialSources.has(skill.source)).slice(0, MAX_FEED_ITEMS)
      : previous?.recommended || [];
    const trendingRows = requests[1].status === "fulfilled"
      ? parseSkillLeaderboard(requests[1].value, "trending").slice(0, MAX_FEED_ITEMS) : [];
    const hotRows = requests[2].status === "fulfilled"
      ? parseSkillLeaderboard(requests[2].value, "hot").slice(0, MAX_FEED_ITEMS) : [];
    const githubRows = requests[4].status === "fulfilled" ? requests[4].value : [];
    const trending = trendingRows.length ? trendingRows : previous?.trending || [];
    const hot = hotRows.length ? hotRows : previous?.hot || [];
    const github = githubRows.length ? githubRows : previous?.github || [];

    if (![recommended, github, hot, trending, weekly, allTime].some((items) => items.length)) {
      throw new Error("在线 Skill 来源暂时都不可用");
    }

    const value = {
      recommended,
      github,
      hot,
      trending,
      weekly,
      allTime,
      fetchedAt: new Date(now()).toISOString(),
      stale: Object.keys(errors).length > 0,
      errors,
      sources: [
        { name: "skills.sh", url: "https://skills.sh", note: "安装量、官方来源与榜单" },
        { name: "SkillsMP", url: "https://skillsmp.com/zh", note: "GitHub 高星 Codex 推荐" },
      ],
    };
    feedCache = { at: now(), value };
    return value;
  }

  return { feed, search };
}

const defaultService = createSkillMarketService();

module.exports = {
  createSkillMarketService,
  getSkillFeed: defaultService.feed,
  normalizeSkillsMpResponse,
  parseCompactNumber,
  parseOfficialSources,
  parseSkillLeaderboard,
  searchSkills: defaultService.search,
};
