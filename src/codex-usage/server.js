"use strict";

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("node:child_process");
const { URL } = require("url");
const { CodexComponentInventory } = require("./codex-components");
const { ExchangeRateReader } = require("./exchange-rate");
const { QuotaHistoryStore } = require("./quota-history");
const { CodexRateLimitReader } = require("./codex-rate-limits");
const { getSkillFeed, searchSkills } = require("./skill-market");
const { WorkspaceUsageStore } = require("./workspace-usage");

const PUBLIC_DIR = path.join(__dirname, "public");
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function serveStatic(res, pathname) {
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const normalized = path.normalize(requested);
  const filePath = path.resolve(PUBLIC_DIR, normalized);
  if (!filePath.startsWith(path.resolve(PUBLIC_DIR) + path.sep)) return false;
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;

  const body = fs.readFileSync(filePath);
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": filePath.endsWith("index.html") ? "no-cache" : "public, max-age=3600",
  });
  res.end(body);
  return true;
}

function validSessionId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function resumeSession(session) {
  const sessionId = session.threadId || session.sessionId;
  if (!validSessionId(sessionId)) throw new Error("会话 ID 无效");
  const cwd = fs.existsSync(session.cwd) ? session.cwd : os.homedir();
  return new Promise((resolve, reject) => {
    const child = process.platform === "win32"
      ? spawn("wt.exe", ["-d", cwd, "codex", "resume", sessionId], { detached: true, stdio: "ignore", windowsHide: false })
      : spawn("codex", ["resume", sessionId], { cwd, detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function createCodexUsageServer(options = {}) {
  const store = options.store || new WorkspaceUsageStore(options);
  const rateLimitReader = options.rateLimitReader || new CodexRateLimitReader({ store });
  const exchangeRateReader = options.exchangeRateReader || new ExchangeRateReader(options);
  const quotaHistoryStore = options.quotaHistoryStore || new QuotaHistoryStore(options);
  const componentInventory = options.componentInventory || new CodexComponentInventory(options);
  const launchSession = options.resumeSession || resumeSession;
  const findSkills = options.searchSkills || searchSkills;
  const loadSkillFeed = options.getSkillFeed || getSkillFeed;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");

    if (url.pathname === "/api/health") {
      json(res, 200, { ok: true, app: "codex-meter" });
      return;
    }

    if (url.pathname === "/api/usage" && req.method === "GET") {
      if (store.status === "idle") void store.startScan(false);
      json(res, 200, store.snapshot({
        from: url.searchParams.get("from"),
        to: url.searchParams.get("to"),
      }));
      return;
    }

    if (url.pathname === "/api/refresh" && req.method === "POST") {
      const scan = store.startScan(url.searchParams.get("full") === "1");
      if (url.searchParams.get("wait") === "1") {
        await scan;
        json(res, 200, { ok: true, status: store.status });
      } else {
        void scan;
        json(res, 202, { ok: true, status: store.status });
      }
      return;
    }

    if (url.pathname === "/api/limits" && req.method === "GET") {
      try {
        json(res, 200, await rateLimitReader.read(url.searchParams.get("refresh") === "1"));
      } catch (error) {
        json(res, 503, { error: error.message });
      }
      return;
    }

    if (url.pathname === "/api/costs" && req.method === "GET") {
      if (store.status === "idle") void store.startScan(false);
      let limits = null;
      let limitError = "";
      try {
        limits = await rateLimitReader.read(url.searchParams.get("refresh") === "1");
      } catch (error) {
        limitError = error.message;
      }
      const exchangeRate = await exchangeRateReader.read(url.searchParams.get("refresh") === "1");
      const costs = store.costSummary({
        from: url.searchParams.get("from"),
        to: url.searchParams.get("to"),
        sevenDay: limits?.sevenDay,
      });
      json(res, 200, {
        limits,
        limitError,
        exchangeRate,
        costs,
        quotaHistory: quotaHistoryStore.record(costs, limits?.sevenDay),
      });
      return;
    }

    if (url.pathname === "/api/components" && req.method === "GET") {
      try {
        json(res, 200, componentInventory.read(url.searchParams.get("refresh") === "1"));
      } catch (error) {
        json(res, 500, { error: error.message });
      }
      return;
    }

    if (url.pathname === "/api/skills/search" && req.method === "GET") {
      try {
        json(res, 200, { items: await findSkills(url.searchParams.get("q")) });
      } catch (error) {
        json(res, 502, { error: error.message });
      }
      return;
    }

    if (url.pathname === "/api/skills/feed" && req.method === "GET") {
      try {
        json(res, 200, await loadSkillFeed(url.searchParams.get("refresh") === "1"));
      } catch (error) {
        json(res, 502, { error: error.message });
      }
      return;
    }

    const sessionRoute = url.pathname.match(/^\/api\/sessions\/([0-9a-f-]+)\/(resume)$/i);
    if (sessionRoute && req.method === "POST") {
      const found = validSessionId(sessionRoute[1]) ? store.findSession(sessionRoute[1]) : null;
      if (!found) {
        json(res, 404, { error: "找不到该会话" });
        return;
      }
      try {
        await launchSession(found.session);
        json(res, 200, { ok: true });
      } catch (error) {
        json(res, 500, { error: error.message });
      }
      return;
    }

    const deleteRoute = url.pathname.match(/^\/api\/sessions\/([0-9a-f-]+)$/i);
    if (deleteRoute && req.method === "DELETE") {
      if (!validSessionId(deleteRoute[1])) {
        json(res, 400, { error: "会话 ID 无效" });
        return;
      }
      try {
        json(res, 200, { ok: true, ...(await store.deleteSession(deleteRoute[1])) });
      } catch (error) {
        json(res, error.message === "找不到该会话" ? 404 : 500, { error: error.message });
      }
      return;
    }

    if (req.method === "GET" && serveStatic(res, url.pathname)) return;

    json(res, 404, { error: "Not found" });
  });

  return { server, store, rateLimitReader };
}

function startServer(options = {}) {
  const port = Number(options.port || process.env.PORT || 7685);
  const host = options.host || "127.0.0.1";
  const { server, store } = createCodexUsageServer(options);
  server.listen(port, host, () => {
    process.stdout.write(`Codex Meter: http://${host}:${port}\n`);
    void store.startScan(false);
  });
  return server;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const portIndex = args.indexOf("--port");
  const port = portIndex >= 0 ? Number(args[portIndex + 1]) : undefined;
  startServer({ port });
}

module.exports = { createCodexUsageServer, resumeSession, searchSkills, startServer, validSessionId };
