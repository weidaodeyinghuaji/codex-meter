"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const HISTORY_SCHEMA_VERSION = 1;

function finiteNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positiveNumber(value) {
  const number = finiteNumber(value);
  return number != null && number > 0 ? number : null;
}

function normalizeRecord(value) {
  if (!value?.resetAt || !Number.isFinite(Date.parse(value.resetAt))) return null;
  return {
    resetAt: new Date(value.resetAt).toISOString(),
    cycleFrom: value.cycleFrom && Number.isFinite(Date.parse(value.cycleFrom))
      ? new Date(value.cycleFrom).toISOString()
      : null,
    observedAt: value.observedAt && Number.isFinite(Date.parse(value.observedAt))
      ? new Date(value.observedAt).toISOString()
      : null,
    usedPercent: finiteNumber(value.usedPercent),
    spentUsd: finiteNumber(value.spentUsd),
    estimatedTotalUsd: positiveNumber(value.estimatedTotalUsd),
    lowerUsd: positiveNumber(value.lowerUsd),
    upperUsd: positiveNumber(value.upperUsd),
    approximateStartDay: Boolean(value.approximateStartDay),
  };
}

function sameRecord(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

class QuotaHistoryStore {
  constructor(options = {}) {
    this.historyPath = options.quotaHistoryPath || path.join(
      options.home || os.homedir(),
      ".codex-meter",
      "quota-history.json",
    );
    this.maxRecords = Number(options.maxQuotaHistoryRecords || 26);
    this.records = this.read();
  }

  read() {
    try {
      const value = JSON.parse(fs.readFileSync(this.historyPath, "utf8"));
      if (value.schema !== HISTORY_SCHEMA_VERSION || !Array.isArray(value.records)) return [];
      return value.records.map(normalizeRecord).filter(Boolean);
    } catch {
      return [];
    }
  }

  write() {
    const dir = path.dirname(this.historyPath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = `${this.historyPath}.${process.pid}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify({
      schema: HISTORY_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      records: this.records,
    }, null, 2), "utf8");
    fs.renameSync(tempPath, this.historyPath);
  }

  upsert(candidate) {
    const next = normalizeRecord(candidate);
    if (!next) return false;
    const index = this.records.findIndex((row) => row.resetAt === next.resetAt);
    const previous = index >= 0 ? this.records[index] : null;
    const merged = previous
      ? {
          ...previous,
          ...next,
          estimatedTotalUsd: next.estimatedTotalUsd ?? previous.estimatedTotalUsd,
          lowerUsd: next.lowerUsd ?? previous.lowerUsd,
          upperUsd: next.upperUsd ?? previous.upperUsd,
          usedPercent: next.usedPercent ?? previous.usedPercent,
        }
      : next;
    if (previous && sameRecord(previous, merged)) return false;
    if (index >= 0) this.records[index] = merged;
    else this.records.push(merged);
    return true;
  }

  record(costs, sevenDay) {
    const current = costs?.quotaCycle;
    if (!current?.resetAt) return this.snapshot(null);
    const weekly = costs.weeklyEquivalent;
    let changed = this.upsert({
      resetAt: current.resetAt,
      cycleFrom: current.from,
      observedAt: costs.generatedAt,
      usedPercent: sevenDay?.usedPercent,
      spentUsd: current.totalUsd,
      estimatedTotalUsd: weekly?.totalUsd,
      lowerUsd: weekly?.lowerUsd,
      upperUsd: weekly?.upperUsd,
      approximateStartDay: current.approximateStartDay,
    });

    const previous = costs.previousQuotaCycle;
    if (previous?.resetAt) {
      changed = this.upsert({
        resetAt: previous.resetAt,
        cycleFrom: previous.from,
        observedAt: previous.resetAt,
        spentUsd: previous.totalUsd,
        approximateStartDay: previous.approximateStartDay,
      }) || changed;
    }

    this.records.sort((left, right) => Date.parse(left.resetAt) - Date.parse(right.resetAt));
    if (this.records.length > this.maxRecords) {
      this.records = this.records.slice(-this.maxRecords);
      changed = true;
    }
    if (changed) this.write();
    return this.snapshot(current.resetAt);
  }

  snapshot(currentResetAt) {
    const currentKey = currentResetAt && Number.isFinite(Date.parse(currentResetAt))
      ? new Date(currentResetAt).toISOString()
      : null;
    const currentIndex = currentKey
      ? this.records.findIndex((row) => row.resetAt === currentKey)
      : this.records.length - 1;
    const current = currentIndex >= 0 ? this.records[currentIndex] : null;
    const previous = currentIndex > 0 ? this.records[currentIndex - 1] : null;
    return {
      current,
      previous,
      referenceTotalUsd: previous?.estimatedTotalUsd ?? null,
      records: this.records.slice().reverse(),
      storage: this.historyPath,
    };
  }
}

module.exports = {
  HISTORY_SCHEMA_VERSION,
  QuotaHistoryStore,
  normalizeRecord,
};
