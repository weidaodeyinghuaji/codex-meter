"use strict";

const MILLION = 1_000_000;
const COST_FIELDS = [
  "inputUsd",
  "cachedInputUsd",
  "cacheWriteUsd",
  "outputUsd",
  "totalUsd",
];

const PRICING = {
  asOf: "2026-07-28",
  currency: "USD",
  unit: "per 1M tokens",
  sourceUrl: "https://developers.openai.com/api/docs/models/compare",
  note: "API 等价估算，不是 ChatGPT/Codex 订阅实际账单；不含工具调用、长上下文、Fast/Priority 和区域处理加价。",
};

const MODEL_PRICES = [
  { pattern: /^gpt-5\.6-terra(?:-|$)/i, model: "gpt-5.6-terra", input: 2.5, cached: 0.25, cacheWrite: 3.125, output: 15 },
  { pattern: /^gpt-5\.6-luna(?:-|$)/i, model: "gpt-5.6-luna", input: 1, cached: 0.1, cacheWrite: 1.25, output: 6 },
  { pattern: /^gpt-5\.6(?:-sol)?(?:-|$)/i, model: "gpt-5.6-sol", input: 5, cached: 0.5, cacheWrite: 6.25, output: 30 },
  { pattern: /^gpt-5\.5(?:-|$)/i, model: "gpt-5.5", input: 5, cached: 0.5, cacheWrite: 5, output: 30 },
  { pattern: /^gpt-5\.4(?:-|$)/i, model: "gpt-5.4", input: 2.5, cached: 0.25, cacheWrite: 2.5, output: 15 },
  { pattern: /^gpt-5\.3-codex(?:-|$)/i, model: "gpt-5.3-codex", input: 1.75, cached: 0.175, cacheWrite: 1.75, output: 14 },
  { pattern: /^gpt-5\.2-codex(?:-|$)/i, model: "gpt-5.2-codex", input: 1.75, cached: 0.175, cacheWrite: 1.75, output: 14 },
  { pattern: /^gpt-5(?:-codex)?(?:-|$)/i, model: "gpt-5-codex", input: 1.25, cached: 0.125, cacheWrite: 1.25, output: 10 },
];

function emptyCost() {
  return {
    inputUsd: 0,
    cachedInputUsd: 0,
    cacheWriteUsd: 0,
    outputUsd: 0,
    totalUsd: 0,
    pricedTokens: 0,
    unpricedTokens: 0,
  };
}

function roundUsd(value) {
  return Math.round(Number(value || 0) * 1e8) / 1e8;
}

function addCost(target, value) {
  if (!value) return target;
  for (const field of COST_FIELDS) target[field] += Number(value[field] || 0);
  target.pricedTokens += Number(value.pricedTokens || 0);
  target.unpricedTokens += Number(value.unpricedTokens || 0);
  return target;
}

function finalizeCost(value) {
  const result = { ...value };
  for (const field of COST_FIELDS) result[field] = roundUsd(result[field]);
  result.pricedTokens = Math.round(Number(result.pricedTokens || 0));
  result.unpricedTokens = Math.round(Number(result.unpricedTokens || 0));
  return result;
}

function resolveModelPrice(model) {
  const name = String(model || "").trim();
  const match = MODEL_PRICES.find((entry) => entry.pattern.test(name));
  return match ? {
    model: match.model,
    input: match.input,
    cached: match.cached,
    cacheWrite: match.cacheWrite,
    output: match.output,
  } : null;
}

function estimateUsageCost(totals, model) {
  const price = resolveModelPrice(model);
  const inputTokens = Number(totals?.input_tokens || 0);
  const cachedTokens = Number(totals?.cached_input_tokens || 0);
  const cacheWriteTokens = Number(totals?.cache_creation_input_tokens || 0);
  const outputTokens = Number(totals?.output_tokens || 0);
  const billableTokens = inputTokens + cachedTokens + cacheWriteTokens + outputTokens;
  if (!price) {
    return { ...emptyCost(), unpricedTokens: billableTokens, model: String(model || "unknown"), supported: false };
  }
  const result = {
    ...emptyCost(),
    model: price.model,
    supported: true,
    inputUsd: inputTokens * price.input / MILLION,
    cachedInputUsd: cachedTokens * price.cached / MILLION,
    cacheWriteUsd: cacheWriteTokens * price.cacheWrite / MILLION,
    outputUsd: outputTokens * price.output / MILLION,
    pricedTokens: billableTokens,
    price,
  };
  result.totalUsd = result.inputUsd + result.cachedInputUsd + result.cacheWriteUsd + result.outputUsd;
  return finalizeCost(result);
}

function dayInTimeZone(value, timeZone) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function daysAgo(now, days, timeZone) {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() - Math.max(0, days - 1));
  return dayInTimeZone(date, timeZone);
}

function costForPeriod(sessions, from, to) {
  const total = emptyCost();
  const byModel = new Map();
  const daily = new Map();
  for (const session of sessions) {
    const rows = Array.isArray(session.dailyModelTotals) && session.dailyModelTotals.length
      ? session.dailyModelTotals
      : session.dailyTotals || [];
    for (const row of rows) {
      if (from && row.day < from) continue;
      if (to && row.day > to) continue;
      const cost = estimateUsageCost(row, row.model || session.model);
      addCost(total, cost);
      const model = cost.model || String(session.model || "unknown");
      if (!byModel.has(model)) byModel.set(model, { model, ...emptyCost(), supported: cost.supported });
      addCost(byModel.get(model), cost);
      if (!daily.has(row.day)) daily.set(row.day, { day: row.day, ...emptyCost() });
      addCost(daily.get(row.day), cost);
    }
  }
  return {
    from: from || null,
    to: to || null,
    ...finalizeCost(total),
    byModel: Array.from(byModel.values())
      .map(finalizeCost)
      .sort((a, b) => b.totalUsd - a.totalUsd),
    daily: Array.from(daily.values())
      .map(finalizeCost)
      .sort((a, b) => a.day.localeCompare(b.day)),
  };
}

function costForTimePeriod(sessions, fromIso, toIso, timeZone) {
  const total = emptyCost();
  const byModel = new Map();
  const daily = new Map();
  for (const session of sessions) {
    for (const row of session.timedModelTotals || []) {
      if (!row.timestamp || (fromIso && row.timestamp < fromIso) || (toIso && row.timestamp > toIso)) continue;
      const cost = estimateUsageCost(row, row.model || session.model);
      addCost(total, cost);
      const model = cost.model || String(session.model || "unknown");
      if (!byModel.has(model)) byModel.set(model, { model, ...emptyCost(), supported: cost.supported });
      addCost(byModel.get(model), cost);
      const day = dayInTimeZone(row.timestamp, timeZone);
      if (!daily.has(day)) daily.set(day, { day, ...emptyCost() });
      addCost(daily.get(day), cost);
    }
  }
  return {
    from: fromIso || null,
    to: toIso || null,
    ...finalizeCost(total),
    byModel: Array.from(byModel.values())
      .map(finalizeCost)
      .sort((a, b) => b.totalUsd - a.totalUsd),
    daily: Array.from(daily.values())
      .map(finalizeCost)
      .sort((a, b) => a.day.localeCompare(b.day)),
  };
}

function estimateWeeklyEquivalent(period, usedPercent) {
  const used = Number(usedPercent);
  const amount = Number(period?.totalUsd);
  if (!(used > 0) || !(amount >= 0)) return null;
  const lowerUsed = Math.max(0.5, used - 0.5);
  const upperUsed = Math.min(100, used + 0.5);
  return {
    totalUsd: roundUsd(amount * 100 / used),
    lowerUsd: roundUsd(amount * 100 / upperUsed),
    upperUsd: roundUsd(amount * 100 / lowerUsed),
    usedPercent: used,
    confidence: "limited",
    basis: "local-api-equivalent",
  };
}

function buildCostSummary(sessions, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const timeZone = options.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = dayInTimeZone(now, timeZone);
  const resetAt = options.sevenDay?.resetAt ? new Date(options.sevenDay.resetAt) : null;
  const windowMinutes = Number(options.sevenDay?.windowMinutes || 10080);
  const cycleStart = resetAt && Number.isFinite(resetAt.getTime())
    ? new Date(resetAt.getTime() - windowMinutes * 60_000)
    : null;
  const cycleFrom = cycleStart ? dayInTimeZone(cycleStart, timeZone) : null;
  const hasTimedRows = sessions.some((session) => Array.isArray(session.timedModelTotals));
  const quotaCycle = cycleStart
    ? {
        ...(hasTimedRows
          ? costForTimePeriod(sessions, cycleStart.toISOString(), now.toISOString(), timeZone)
          : costForPeriod(sessions, cycleFrom, today)),
        resetAt: resetAt.toISOString(),
        approximateStartDay: !hasTimedRows,
      }
    : null;
  const previousCycleStart = cycleStart
    ? new Date(cycleStart.getTime() - windowMinutes * 60_000)
    : null;
  const previousQuotaCycle = previousCycleStart && hasTimedRows
    ? {
        ...costForTimePeriod(
          sessions,
          previousCycleStart.toISOString(),
          new Date(cycleStart.getTime() - 1).toISOString(),
          timeZone,
        ),
        from: previousCycleStart.toISOString(),
        to: cycleStart.toISOString(),
        resetAt: cycleStart.toISOString(),
        approximateStartDay: false,
      }
    : null;
  return {
    pricing: PRICING,
    generatedAt: now.toISOString(),
    selected: costForPeriod(sessions, options.from || null, options.to || null),
    sevenDays: costForPeriod(sessions, daysAgo(now, 7, timeZone), today),
    thirtyDays: costForPeriod(sessions, daysAgo(now, 30, timeZone), today),
    ninetyDays: costForPeriod(sessions, daysAgo(now, 90, timeZone), today),
    allTime: costForPeriod(sessions, null, today),
    quotaCycle,
    previousQuotaCycle,
    weeklyEquivalent: estimateWeeklyEquivalent(quotaCycle, options.sevenDay?.usedPercent),
  };
}

module.exports = {
  MODEL_PRICES,
  PRICING,
  buildCostSummary,
  costForPeriod,
  costForTimePeriod,
  estimateWeeklyEquivalent,
  estimateUsageCost,
  resolveModelPrice,
};
