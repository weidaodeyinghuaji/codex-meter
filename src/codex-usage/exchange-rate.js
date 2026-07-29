"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const ECB_DAILY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5_000;

function parseEcbRates(xml) {
  const text = String(xml || "");
  const date = text.match(/\btime=['"]([^'"]+)['"]/i)?.[1];
  const eurUsd = Number(text.match(/\bcurrency=['"]USD['"]\s+rate=['"]([^'"]+)['"]/i)?.[1]);
  const eurCny = Number(text.match(/\bcurrency=['"]CNY['"]\s+rate=['"]([^'"]+)['"]/i)?.[1]);
  if (!date || !Number.isFinite(eurUsd) || eurUsd <= 0 || !Number.isFinite(eurCny) || eurCny <= 0) {
    throw new Error("ECB 汇率响应缺少 USD 或 CNY");
  }
  return {
    base: "USD",
    quote: "CNY",
    rate: Math.round(eurCny / eurUsd * 1e6) / 1e6,
    asOf: date,
    source: "European Central Bank",
    sourceUrl: ECB_DAILY_URL,
  };
}

async function fetchText(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "CodexMeter/1.10" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`ECB 汇率请求失败：HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

class ExchangeRateReader {
  constructor(options = {}) {
    this.url = options.url || ECB_DAILY_URL;
    this.cachePath = options.cachePath || path.join(
      os.homedir(), ".codex-meter", "exchange-rate.json",
    );
    this.fetchText = options.fetchText || fetchText;
    this.maxAgeMs = options.maxAgeMs ?? CACHE_MAX_AGE_MS;
    this.now = options.now || (() => Date.now());
    this.cached = null;
  }

  readCache() {
    if (this.cached) return this.cached;
    try {
      const value = JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
      if (Number.isFinite(Number(value?.rate)) && Number(value.rate) > 0) {
        this.cached = value;
        return value;
      }
    } catch { }
    return null;
  }

  writeCache(value) {
    try {
      fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
      fs.writeFileSync(this.cachePath, JSON.stringify(value, null, 2), "utf8");
    } catch { }
  }

  async read(force = false) {
    const cached = this.readCache();
    const age = this.now() - Number(cached?.fetchedAt || 0);
    if (!force && cached && age >= 0 && age < this.maxAgeMs) return cached;
    try {
      const value = {
        ...parseEcbRates(await this.fetchText(this.url)),
        fetchedAt: this.now(),
        stale: false,
      };
      this.cached = value;
      this.writeCache(value);
      return value;
    } catch (error) {
      if (cached) return { ...cached, stale: true, error: error.message };
      return {
        base: "USD",
        quote: "CNY",
        rate: null,
        asOf: null,
        source: "European Central Bank",
        sourceUrl: ECB_DAILY_URL,
        fetchedAt: null,
        stale: true,
        error: error.message,
      };
    }
  }
}

module.exports = {
  ECB_DAILY_URL,
  ExchangeRateReader,
  parseEcbRates,
};
