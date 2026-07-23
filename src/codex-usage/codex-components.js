"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function unquote(value) {
  const text = String(value || "").trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try { return JSON.parse(text); } catch { return text.slice(1, -1); }
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1);
  return text;
}

function parseBoolean(value, fallback = true) {
  if (/^true$/i.test(String(value || "").trim())) return true;
  if (/^false$/i.test(String(value || "").trim())) return false;
  return fallback;
}

function cleanText(value) {
  return unquote(value).replace(/\s+/g, " ").trim();
}

function parseFrontMatter(filePath) {
  try {
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    if (lines[0]?.trim() !== "---") return {};
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (end < 0) return {};
    const values = {};
    for (let index = 1; index < end; index += 1) {
      const match = lines[index].match(/^([A-Za-z][\w-]*):\s*(.*)$/);
      if (!match) continue;
      const [, key, raw] = match;
      if (raw === ">" || raw === "|" || raw === ">-" || raw === "|-") {
        const parts = [];
        while (index + 1 < end && /^\s+/.test(lines[index + 1])) parts.push(lines[++index].trim());
        values[key] = parts.join(" ");
      } else {
        values[key] = cleanText(raw);
      }
    }
    return values;
  } catch {
    return {};
  }
}

function parseConfig(text) {
  const plugins = [];
  const mcpServers = [];
  let current = null;

  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    const pluginSection = line.match(/^\[plugins\."([^"]+)"\]$/);
    const mcpSection = line.match(/^\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]$/);
    if (pluginSection) {
      current = { type: "plugin", value: { id: pluginSection[1], enabled: true } };
      plugins.push(current.value);
      continue;
    }
    if (mcpSection) {
      current = { type: "mcp", value: { name: mcpSection[1] || mcpSection[2], enabled: true } };
      mcpServers.push(current.value);
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      continue;
    }
    if (!current || !line || line.startsWith("#")) continue;
    const property = line.match(/^([A-Za-z][\w-]*)\s*=\s*(.+)$/);
    if (!property) continue;
    const [, key, rawValue] = property;
    if (key === "enabled") current.value.enabled = parseBoolean(rawValue);
    if (key === "disabled") current.value.enabled = !parseBoolean(rawValue, false);
    if (current.type === "mcp" && key === "command") current.value.command = cleanText(rawValue);
    if (current.type === "mcp" && key === "url") current.value.url = cleanText(rawValue);
  }
  return { plugins, mcpServers };
}

function readJson(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return null; }
}

function directories(root) {
  try { return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); }
  catch { return []; }
}

function findPluginManifest(pluginsRoot, id) {
  const splitAt = id.lastIndexOf("@");
  const name = splitAt > 0 ? id.slice(0, splitAt) : id;
  const source = splitAt > 0 ? id.slice(splitAt + 1) : "manual";
  const base = source === "manual"
    ? path.join(pluginsRoot, "manual", name)
    : path.join(pluginsRoot, "cache", source, name);
  const direct = path.join(base, ".codex-plugin", "plugin.json");
  if (fs.existsSync(direct)) return { filePath: direct, name, source };

  const candidates = directories(base)
    .map((version) => path.join(base, version, ".codex-plugin", "plugin.json"))
    .filter((filePath) => fs.existsSync(filePath))
    .sort((a, b) => {
      try { return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs; } catch { return 0; }
    });
  return { filePath: candidates[0] || "", name, source };
}

function scanSkillDirectory(root, source = "个人", pluginId = "") {
  const items = [];
  for (const directory of directories(root)) {
    const filePath = path.join(root, directory, "SKILL.md");
    if (!fs.existsSync(filePath)) continue;
    const metadata = parseFrontMatter(filePath);
    items.push({
      id: directory,
      name: metadata.name || directory,
      description: metadata.description || "未提供说明",
      source,
      pluginId,
      path: filePath,
    });
  }
  return items;
}

function pluginRecord(config, pluginsRoot) {
  const located = findPluginManifest(pluginsRoot, config.id);
  const manifest = located.filePath ? readJson(located.filePath) : null;
  const root = located.filePath ? path.dirname(path.dirname(located.filePath)) : "";
  const interfaceInfo = manifest?.interface || {};
  const skillRoots = (Array.isArray(manifest?.skills) ? manifest.skills : [manifest?.skills])
    .filter((value) => typeof value === "string" && value.trim());
  const contributedSkills = root
    ? skillRoots.flatMap((value) => scanSkillDirectory(path.resolve(root, value), "插件", config.id))
      .filter((skill, index, items) => items.findIndex((item) => item.name === skill.name) === index)
    : [];
  const capabilities = [];
  if (contributedSkills.length) capabilities.push(`${contributedSkills.length} 个 Skill`);
  if (manifest?.mcpServers) capabilities.push("MCP");
  if (manifest?.apps) capabilities.push("App");
  return {
    id: config.id,
    name: manifest?.name || located.name,
    displayName: interfaceInfo.displayName || manifest?.name || located.name,
    description: interfaceInfo.shortDescription || manifest?.description || "已在 Codex 配置中注册",
    version: manifest?.version || "未知",
    source: located.source,
    enabled: config.enabled !== false,
    skillCount: contributedSkills.length,
    hasMcp: Boolean(manifest?.mcpServers),
    hasApp: Boolean(manifest?.apps),
    capabilities,
    path: root,
    contributedSkills,
  };
}

function mcpRecord(config) {
  const command = config.command ? path.basename(config.command) : "";
  let endpoint = "";
  if (config.url) {
    try { endpoint = new URL(config.url).origin; } catch { endpoint = "远程地址"; }
  }
  return {
    name: config.name,
    enabled: config.enabled !== false,
    transport: config.url ? "HTTP" : config.command ? "stdio" : "已配置",
    detail: endpoint || command || "Codex 配置",
    source: "config.toml",
  };
}

function scanCodexComponents(options = {}) {
  const codexHome = options.codexHome || process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const configPath = options.configPath || path.join(codexHome, "config.toml");
  const skillRoot = options.skillRoot || path.join(codexHome, "skills");
  const pluginsRoot = options.pluginsRoot || path.join(codexHome, "plugins");
  let configText = "";
  try { configText = fs.readFileSync(configPath, "utf8"); } catch { /* Empty inventory is valid. */ }
  const parsed = parseConfig(configText);
  const plugins = parsed.plugins.map((item) => pluginRecord(item, pluginsRoot));
  const pluginSkillOwners = new Map();
  for (const plugin of plugins) {
    for (const skill of plugin.contributedSkills) pluginSkillOwners.set(skill.name.toLocaleLowerCase("en-US"), plugin.id);
    delete plugin.contributedSkills;
  }
  const skills = scanSkillDirectory(skillRoot).map((skill) => {
    const pluginId = pluginSkillOwners.get(skill.name.toLocaleLowerCase("en-US")) || "";
    return pluginId ? { ...skill, source: "插件", pluginId } : skill;
  }).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  const mcpServers = parsed.mcpServers.map(mcpRecord).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

  return {
    scannedAt: new Date().toISOString(),
    counts: { plugins: plugins.length, mcp: mcpServers.length, skills: skills.length },
    plugins,
    mcpServers,
    skills,
  };
}

class CodexComponentInventory {
  constructor(options = {}) {
    this.options = options;
    this.cache = null;
    this.cachedAt = 0;
  }

  read(force = false) {
    if (!force && this.cache && Date.now() - this.cachedAt < 15_000) return this.cache;
    this.cache = scanCodexComponents(this.options);
    this.cachedAt = Date.now();
    return this.cache;
  }
}

module.exports = { CodexComponentInventory, parseConfig, parseFrontMatter, scanCodexComponents };
