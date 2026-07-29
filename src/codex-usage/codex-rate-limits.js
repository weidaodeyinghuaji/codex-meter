"use strict";

const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const FIVE_HOUR_MINUTES = 5 * 60;
const SEVEN_DAY_MINUTES = 7 * 24 * 60;
const SESSION_FALLBACK_MAX_AGE_MS = 15 * 60_000;
const RPC_CACHE_MAX_AGE_MS = 30 * 60_000;

function numberOrUndefined(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function clampPercent(value) {
  const number = numberOrUndefined(value);
  return number === undefined ? undefined : Math.max(0, Math.min(100, number));
}

function timestampToIso(value) {
  const seconds = numberOrUndefined(value);
  if (seconds === undefined) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeRateLimitWindow(value) {
  if (!value || typeof value !== "object") return null;
  const usedPercent = clampPercent(value.usedPercent ?? value.used_percent);
  const windowMinutes = numberOrUndefined(
    value.windowDurationMins ?? value.windowMinutes ?? value.window_minutes,
  );
  const resetAt = timestampToIso(value.resetsAt ?? value.resets_at);
  if (usedPercent === undefined && windowMinutes === undefined && !resetAt) return null;
  return {
    usedPercent: usedPercent ?? null,
    remainingPercent: usedPercent === undefined ? null : 100 - usedPercent,
    windowMinutes: windowMinutes ?? null,
    resetAt,
  };
}

function mapCodexRateLimits(rateLimits) {
  const source = rateLimits?.rateLimits || rateLimits || {};
  const windows = [source.primary, source.secondary]
    .map(normalizeRateLimitWindow)
    .filter(Boolean);
  const findDuration = (minutes) => windows.find((item) => Math.abs(Number(item.windowMinutes) - minutes) <= 1) || null;
  return {
    fiveHour: findDuration(FIVE_HOUR_MINUTES),
    sevenDay: findDuration(SEVEN_DAY_MINUTES),
    planType: source.planType || source.plan_type || null,
  };
}

function mergeLimits(primary, fallback) {
  return {
    fiveHour: primary.fiveHour || fallback.fiveHour || null,
    sevenDay: primary.sevenDay || fallback.sevenDay || null,
    planType: primary.planType || fallback.planType || null,
  };
}

function hasLimitWindow(window) {
  return Boolean(window) && Number.isFinite(Number(window.windowMinutes));
}

function hasRateLimitData(limits) {
  return hasLimitWindow(limits?.fiveHour) || hasLimitWindow(limits?.sevenDay);
}

function usableFallbackWindow(window, observedAt, now = Date.now(), maxAgeMs = SESSION_FALLBACK_MAX_AGE_MS) {
  if (!window) return null;
  const observed = new Date(observedAt || 0).getTime();
  if (!Number.isFinite(observed) || observed > now + 60_000 || now - observed > maxAgeMs) return null;
  if (window.resetAt && new Date(window.resetAt).getTime() <= now) return null;
  return window;
}

function findCodexBinary() {
  if (process.env.CODEX_PATH) return process.env.CODEX_PATH;
  try {
    const command = process.platform === "win32" ? "where.exe" : "which";
    const rows = execFileSync(command, ["codex"], { encoding: "utf8", windowsHide: true })
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (process.platform === "win32") {
      return rows.find((value) => /\.cmd$/i.test(value))
        || rows.find((value) => /\.exe$/i.test(value) && !/\\WindowsApps\\/i.test(value))
        || rows.find((value) => /\.exe$/i.test(value))
        || rows[0]
        || null;
    }
    return rows[0] || null;
  } catch {
    return null;
  }
}

function fetchCodexRateLimitsRpc(options = {}) {
  const codexPath = options.codexPath || findCodexBinary();
  if (!codexPath) return Promise.resolve({ limits: {}, message: "PATH 中找不到 codex" });

  return new Promise((resolve) => {
    let processRef;
    let buffer = "";
    let nextId = 0;
    let settled = false;
    const responses = new Map();
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (processRef && !processRef.killed) processRef.kill();
      resolve(value);
    };

    try {
      const codexArgs = ["-s", "read-only", "-a", "untrusted", "app-server"];
      const usesCmdShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(codexPath);
      const npmEntry = usesCmdShim
        ? path.join(path.dirname(codexPath), "node_modules", "@openai", "codex", "bin", "codex.js")
        : null;
      const command = npmEntry && fs.existsSync(npmEntry) ? process.execPath : codexPath;
      const args = npmEntry && fs.existsSync(npmEntry) ? [npmEntry, ...codexArgs] : codexArgs;
      processRef = spawn(command, args, {
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch (error) {
      finish({ limits: {}, message: `启动 Codex 额度服务失败：${error.message}` });
      return;
    }

    processRef.on("error", (error) => finish({ limits: {}, message: `Codex 额度服务出错：${error.message}` }));
    processRef.stdout.on("data", (chunk) => {
      buffer += String(chunk);
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        try {
          const message = JSON.parse(line);
          if (message.id != null) responses.set(message.id, message);
        } catch { }
      }
    });

    const request = async (method, params = {}, timeoutMs = 5_000) => {
      const id = ++nextId;
      processRef.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (responses.has(id)) {
          const response = responses.get(id);
          responses.delete(id);
          return response;
        }
        await new Promise((done) => setTimeout(done, 40));
      }
      return null;
    };

    (async () => {
      const initialized = await request("initialize", {
        clientInfo: { name: "codex-meter", version: "1.11.0" },
      });
      if (!initialized || initialized.error) {
        finish({ limits: {}, message: "初始化 Codex 额度服务失败" });
        return;
      }
      processRef.stdin.write(`${JSON.stringify({ method: "initialized", params: {} })}\n`);
      const response = await request("account/rateLimits/read");
      if (!response || response.error) {
        finish({ limits: {}, message: "读取 Codex 额度失败" });
        return;
      }
      finish({ limits: mapCodexRateLimits(response.result?.rateLimits || {}) });
    })().catch((error) => finish({ limits: {}, message: `读取 Codex 额度失败：${error.message}` }));
  });
}

class CodexRateLimitReader {
  constructor(options = {}) {
    this.store = options.store || null;
    this.codexPath = options.codexPath || null;
    this.cacheTtlMs = Number(options.cacheTtlMs || 5_000);
    this.fetchRateLimits = options.fetchRateLimits || fetchCodexRateLimitsRpc;
    this.now = options.now || Date.now;
    this.cached = null;
    this.pending = null;
    this.lastRpc = { fiveHour: null, sevenDay: null, planType: null };
  }

  async read(force = false) {
    if (!force && this.cached && this.now() - this.cached.checkedAtMs < this.cacheTtlMs) return this.cached.value;
    if (this.pending) return this.pending;
    this.pending = this.readFresh().finally(() => { this.pending = null; });
    return this.pending;
  }

  async readFresh() {
    const now = this.now();
    const fallbackEvents = this.store?.recentRateLimits?.()
      || [this.store?.latestRateLimits?.()].filter(Boolean);
    let fallback = { fiveHour: null, sevenDay: null, planType: null };
    const fallbackObservedAt = { fiveHour: null, sevenDay: null };
    for (const event of fallbackEvents) {
      const mapped = mapCodexRateLimits(event.value || {});
      mapped.fiveHour = usableFallbackWindow(mapped.fiveHour, event.observedAt, now);
      mapped.sevenDay = usableFallbackWindow(mapped.sevenDay, event.observedAt, now);
      const before = Boolean(fallback.fiveHour) && Boolean(fallback.sevenDay);
      if (!fallback.fiveHour && mapped.fiveHour) fallbackObservedAt.fiveHour = event.observedAt || null;
      if (!fallback.sevenDay && mapped.sevenDay) fallbackObservedAt.sevenDay = event.observedAt || null;
      fallback = mergeLimits(fallback, mapped);
      if (before || (fallback.fiveHour && fallback.sevenDay)) break;
    }

    const rpc = await this.fetchRateLimits({ codexPath: this.codexPath });
    const live = rpc.limits || {};
    const cachedRpc = { fiveHour: null, sevenDay: null, planType: this.lastRpc.planType };
    for (const key of ["fiveHour", "sevenDay"]) {
      const saved = this.lastRpc[key];
      if (saved) cachedRpc[key] = usableFallbackWindow(saved.value, saved.observedAt, now, RPC_CACHE_MAX_AGE_MS);
      if (hasLimitWindow(live[key])) this.lastRpc[key] = { value: live[key], observedAt: new Date(now).toISOString() };
    }
    if (live.planType) this.lastRpc.planType = live.planType;

    const authoritative = mergeLimits(live, cachedRpc);
    const limits = mergeLimits(authoritative, fallback);
    const usedRpcCache = (!live.fiveHour && Boolean(cachedRpc.fiveHour))
      || (!live.sevenDay && Boolean(cachedRpc.sevenDay));
    const usedFallback = (!authoritative.fiveHour && Boolean(fallback.fiveHour))
      || (!authoritative.sevenDay && Boolean(fallback.sevenDay));
    const hasLive = hasRateLimitData(live);
    const sourceParts = [];
    if (hasLive) sourceParts.push("codex-rpc");
    if (usedRpcCache) sourceParts.push("cache");
    if (usedFallback) sourceParts.push("session");
    if (!sourceParts.length) sourceParts.push("unavailable");
    const observations = [
      hasLive ? now : null,
      usedRpcCache ? Math.max(
        cachedRpc.fiveHour ? new Date(this.lastRpc.fiveHour.observedAt).getTime() : 0,
        cachedRpc.sevenDay ? new Date(this.lastRpc.sevenDay.observedAt).getTime() : 0,
      ) : null,
      usedFallback ? Math.max(
        fallbackObservedAt.fiveHour ? new Date(fallbackObservedAt.fiveHour).getTime() : 0,
        fallbackObservedAt.sevenDay ? new Date(fallbackObservedAt.sevenDay).getTime() : 0,
      ) : null,
    ].filter(Number.isFinite);
    const value = {
      ...limits,
      checkedAt: new Date(now).toISOString(),
      observedAt: observations.length ? new Date(Math.max(...observations)).toISOString() : null,
      source: sourceParts.join("+"),
      message: rpc.message || null,
    };
    this.cached = { checkedAtMs: now, value };
    return value;
  }
}

module.exports = {
  CodexRateLimitReader,
  FIVE_HOUR_MINUTES,
  RPC_CACHE_MAX_AGE_MS,
  SESSION_FALLBACK_MAX_AGE_MS,
  SEVEN_DAY_MINUTES,
  fetchCodexRateLimitsRpc,
  hasRateLimitData,
  mapCodexRateLimits,
  mergeLimits,
  normalizeRateLimitWindow,
  usableFallbackWindow,
};
