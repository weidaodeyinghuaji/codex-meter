"use strict";

const app = document.getElementById("app");
const toast = document.getElementById("toast");
const PRODUCT_NAME = "Codex Meter";
const urlParams = new URLSearchParams(location.search);
const isWidget = urlParams.get("widget") === "1";
const validViews = new Set(["overview", "projects", "skills"]);
const requestedView = urlParams.get("view");
const MARKET_SECTIONS = {
  recommended: { label: "官方推荐", title: "官方来源推荐", description: "技术厂商官方仓库中安装量靠前的 Skill", metric: "installs", metricLabel: "总安装", sourceRank: false },
  github: { label: "SkillsMP", title: "SkillsMP · Codex 高星来源", description: "从 SkillsMP 大目录搜索 Codex，并按 GitHub Stars 展示；不是安装量或质量评分", metric: "stars", metricLabel: "GitHub Stars", sourceRank: false },
  everything: { label: "中文精选", title: "EverythingSkill · 中文精选热榜", description: "开源人工策展目录，按 GitHub Stars 排序；样本较小，不与安装榜混排", metric: "stars", metricLabel: "GitHub Stars", sourceRank: false },
  hot: { label: "实时热榜", title: "实时热榜", description: "最近 1 小时安装量及相对昨日同时段变化", metric: "hourlyInstalls", metricLabel: "近 1 小时" },
  trending: { label: "24 小时趋势", title: "24 小时趋势", description: "skills.sh 最近 24 小时安装趋势", metric: "periodInstalls", metricLabel: "24 小时安装" },
  weekly: { label: "每周下载", title: "每周下载量榜", description: "8 周活动数据中的最新一周安装量", metric: "weeklyInstalls", metricLabel: "最新周安装", sourceRank: false },
  allTime: { label: "总榜", title: "累计安装总榜", description: "skills.sh 全部时间累计安装排名", metric: "installs", metricLabel: "总安装" },
};
const requestedMarketSection = urlParams.get("marketSection") || localStorage.getItem("codex-market-section");
const savedComponentTab = urlParams.get("skillTab") || localStorage.getItem("codex-skill-tab");
const validComponentTabs = new Set(["plugins", "mcp", "skills", "market"]);

const state = {
  data: null,
  range: localStorage.getItem("codex-usage-range") || "30",
  customFrom: localStorage.getItem("codex-usage-from") || "",
  customTo: localStorage.getItem("codex-usage-to") || "",
  view: validViews.has(requestedView) ? requestedView
    : validViews.has(localStorage.getItem("codex-usage-view"))
      ? localStorage.getItem("codex-usage-view") : "overview",
  projectQuery: "",
  skillQuery: "",
  skillTab: validComponentTabs.has(savedComponentTab) ? savedComponentTab : "plugins",
  components: null,
  componentStatus: "idle",
  componentError: "",
  marketQuery: urlParams.get("q") || "",
  marketResults: [],
  marketStatus: "idle",
  marketError: "",
  marketFeed: null,
  marketFeedStatus: "idle",
  marketFeedError: "",
  marketSection: Object.hasOwn(MARKET_SECTIONS, requestedMarketSection) ? requestedMarketSection : "recommended",
  limits: null,
  limitError: "",
  costs: null,
  quotaHistory: null,
  exchangeRate: null,
  costCurrency: localStorage.getItem("codex-cost-currency") === "CNY" ? "CNY" : "USD",
  costError: "",
  refreshSeconds: Number(localStorage.getItem("codex-limit-refresh") || 15),
  sort: "usage",
  expanded: new Set(),
  showCustomRange: false,
  timer: null,
  limitTimer: null,
  countdownTimer: null,
  marketFeedTimer: null,
};

const ICONS = {
  bolt: ["M13 2 4.5 13H11l-1 9L19.5 11H13z"],
  overview: ["M3 3h7v7H3z", "M14 3h7v4h-7z", "M14 11h7v10h-7z", "M3 14h7v7H3z"],
  folder: ["M3 6.5A1.5 1.5 0 0 1 4.5 5h5l2 2h8A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z"],
  sparkles: ["m12 3 1.2 3.2L16.5 7.5l-3.3 1.3L12 12l-1.2-3.2-3.3-1.3 3.3-1.3z", "m18.5 13 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z", "m6 14 .9 2.5 2.6.9-2.6 1L6 21l-1-2.6-2.5-1 2.5-.9z"],
  refresh: ["M20 6v5h-5", "M4 18v-5h5", "M18.5 9A7 7 0 0 0 6.2 6.2L4 8", "M5.5 15A7 7 0 0 0 17.8 17.8L20 16"],
  search: ["m21 21-4.35-4.35", "M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0"],
  chevron: ["m9 18 6-6-6-6"],
  copy: ["M8 8h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z", "M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"],
  external: ["M14 3h7v7", "m10 14 11-11", "M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"],
  download: ["M12 3v12", "m7 10 5 5 5-5", "M5 21h14"],
  moon: ["M21 12.8A8.5 8.5 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"],
  sun: ["M12 4V2", "M12 22v-2", "m4.93 4.93-1.42-1.42", "m20.49 20.49-1.42-1.42", "M4 12H2", "M22 12h-2", "m4.93 19.07-1.42 1.42", "m20.49 3.51-1.42 1.42", "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0"],
  check: ["m5 12 4 4L19 6"],
  clock: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20", "M12 6v6l4 2"],
  file: ["M6 2h8l4 4v16H6z", "M14 2v5h5", "M9 13h6", "M9 17h6"],
  play: ["M8 5v14l11-7z"],
  trash: ["M4 7h16", "M9 7V4h6v3", "M7 7l1 14h8l1-14", "M10 11v6", "M14 11v6"],
  plug: ["M12 22v-5", "M9 8V2", "M15 8V2", "M18 8v5a6 6 0 0 1-12 0V8z"],
  server: ["M4 4h16v6H4z", "M4 14h16v6H4z", "M8 7h.01", "M8 17h.01"],
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function icon(name, size = 18) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of ICONS[name] || []) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

function actionButton(label, iconName, handler, className = "icon-action") {
  const button = el("button", className);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.appendChild(icon(iconName));
  button.addEventListener("click", handler);
  return button;
}

function formatTokens(value) {
  const number = Number(value || 0);
  if (number >= 1e9) return `${(number / 1e9).toFixed(number >= 1e10 ? 1 : 2)}B`;
  if (number >= 1e6) return `${(number / 1e6).toFixed(number >= 1e7 ? 1 : 2)}M`;
  if (number >= 1e3) return `${(number / 1e3).toFixed(number >= 1e4 ? 1 : 2)}K`;
  return Math.round(number).toLocaleString("zh-CN");
}

function exactTokens(value) {
  return Math.round(Number(value || 0)).toLocaleString("zh-CN");
}

function formatUsd(value, precise = false) {
  const amount = Number(value || 0);
  const digits = precise || Math.abs(amount) < .01 ? 4 : 2;
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function formatMoney(value, precise = false) {
  const usd = Number(value || 0);
  if (state.costCurrency === "CNY") {
    const rate = Number(state.exchangeRate?.rate);
    if (!Number.isFinite(rate) || rate <= 0) return "--";
    const amount = usd * rate;
    const digits = precise || Math.abs(amount) < .01 ? 4 : 2;
    return `¥${amount.toLocaleString("zh-CN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}`;
  }
  return formatUsd(usd, precise);
}

function formatCount(value) {
  const number = Number(value || 0);
  const absolute = Math.abs(number);
  const sign = number < 0 ? "-" : "";
  if (absolute >= 1e9) return `${sign}${(absolute / 1e9).toFixed(absolute >= 1e10 ? 1 : 2)}B`;
  if (absolute >= 1e6) return `${sign}${(absolute / 1e6).toFixed(absolute >= 1e7 ? 1 : 2)}M`;
  if (absolute >= 1e3) return `${sign}${(absolute / 1e3).toFixed(absolute >= 1e4 ? 1 : 2)}K`;
  return Math.round(number).toLocaleString("zh-CN");
}

function formatDate(value, withTime = false) {
  if (!value) return "未知时间";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知时间";
  return new Intl.DateTimeFormat("zh-CN", withTime
    ? { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }
    : { year: "numeric", month: "numeric", day: "numeric" }).format(date);
}

function localDay(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function rangeParams() {
  if (state.range === "all") return "";
  if (state.range === "custom" && state.customFrom && state.customTo) {
    return `?from=${encodeURIComponent(state.customFrom)}&to=${encodeURIComponent(state.customTo)}`;
  }
  const days = Number(state.range || 30);
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - Math.max(0, days - 1));
  return `?from=${localDay(from)}&to=${localDay(to)}`;
}

function rangeLabel() {
  if (state.range === "1") return "今天";
  if (state.range === "all") return "全部时间";
  if (state.range === "custom") return `${state.customFrom || "开始"} 至 ${state.customTo || "结束"}`;
  return `近 ${state.range} 天`;
}

function tokenParts(totals) {
  return [
    ["input", "输入", Number(totals?.input_tokens || 0)],
    ["cache", "缓存", Number(totals?.cached_input_tokens || 0) + Number(totals?.cache_creation_input_tokens || 0)],
    ["output", "输出", Number(totals?.output_tokens || 0)],
    ["reasoning", "推理", Number(totals?.reasoning_output_tokens || 0)],
  ];
}

function tokenTrack(totals, mini = false) {
  const track = el("div", mini ? "token-track mini" : "token-track");
  const parts = tokenParts(totals);
  const sum = Math.max(1, parts.reduce((total, part) => total + part[2], 0));
  for (const [name, label, value] of parts) {
    const segment = el("span", `token-segment ${name}`);
    segment.style.width = `${(value / sum) * 100}%`;
    segment.title = `${label} ${exactTokens(value)}`;
    track.appendChild(segment);
  }
  return track;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

async function copyText(value, success = "已复制") {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const input = el("textarea");
    input.value = value;
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    input.remove();
  }
  showToast(success);
}

function openFolder(folderPath) {
  if (window.chrome?.webview) {
    window.chrome.webview.postMessage(JSON.stringify({ type: "open-folder", path: folderPath }));
    showToast("正在打开文件夹");
    return;
  }
  void copyText(folderPath, "浏览器模式无法直接打开，路径已复制");
}

function openExternal(url) {
  window.open(url, "_blank", "noopener,noreferrer");
}

function formatCountdown(resetAt) {
  if (!resetAt) return "暂无刷新时间";
  const remaining = Math.max(0, new Date(resetAt).getTime() - Date.now());
  if (!Number.isFinite(remaining)) return "暂无刷新时间";
  const totalMinutes = Math.floor(remaining / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return `${days} 天 ${hours} 小时后刷新`;
  if (hours) return `${hours} 小时 ${minutes} 分后刷新`;
  return `${minutes} 分后刷新`;
}

function updateCountdowns() {
  for (const node of document.querySelectorAll("[data-reset-at]")) {
    node.textContent = formatCountdown(node.dataset.resetAt);
  }
}

async function resumeSession(sessionId) {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/resume`, { method: "POST" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    showToast("已在 Windows Terminal 中继续该任务");
  } catch (error) {
    showToast(`继续任务失败：${error.message}`);
  }
}

async function deleteSession(sessionId, title) {
  if (!confirm(`确定将“${title}”移入 Codex Meter 回收站吗？\n\n原始会话日志不会永久删除，可在 .codex-meter\\trash 中找回。`)) return;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    showToast("会话已移入本地回收站");
    await load();
  } catch (error) {
    showToast(`删除失败：${error.message}`);
  }
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const link = el("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast(`已导出 ${filename}`);
}

function exportJson() {
  downloadFile(`codex-meter-usage-${localDay(new Date())}.json`, JSON.stringify(state.data, null, 2), "application/json;charset=utf-8");
}

function exportCsv() {
  const rows = [["project", "path", "session_title", "session_id", "model", "updated_at", "selected_tokens", "all_time_tokens"]];
  for (const project of state.data?.projects || []) {
    for (const session of project.sessions) {
      rows.push([project.name, project.path, session.title, session.id, session.model || "", session.updatedAt || "", session.totals.total_tokens, session.allTimeTotal]);
    }
  }
  const csv = rows.map((row) => row.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
  downloadFile(`codex-meter-sessions-${localDay(new Date())}.csv`, `\ufeff${csv}`, "text/csv;charset=utf-8");
}

function renderWidget(data) {
  app.className = "web-widget";
  app.replaceChildren();
  const head = el("div", "widget-head");
  const brand = el("div", "widget-brand");
  const mark = el("span", "brand-mark");
  mark.appendChild(icon("bolt", 16));
  brand.append(mark, el("strong", "", PRODUCT_NAME));
  head.append(brand, el("span", "widget-period", rangeLabel()));
  const total = el("div", "widget-total", formatTokens(data.totals.total_tokens));
  total.title = exactTokens(data.totals.total_tokens);
  const top = data.projects?.[0];
  const project = el("div", "widget-project");
  project.append(el("span", "", top?.name || "暂无项目"), el("strong", "", top ? formatTokens(top.totals.total_tokens) : "0"));
  app.append(head, el("div", "widget-kicker", "TOTAL TOKENS"), total, tokenTrack(data.totals), project);
}

function setView(view) {
  state.view = view;
  localStorage.setItem("codex-usage-view", view);
  render();
  if (view === "skills" && state.componentStatus === "idle") void loadComponents();
}

function renderTopBar() {
  const header = el("header", "top-bar");
  const brand = el("div", "brand");
  const mark = el("span", "brand-mark");
  mark.appendChild(icon("bolt", 18));
  brand.append(mark, el("strong", "", PRODUCT_NAME), el("span", "product-badge", "CODEX"));

  const nav = el("nav", "top-nav");
  nav.setAttribute("aria-label", "主导航");
  for (const [view, label] of [["overview", "概览"], ["projects", "项目"], ["skills", "组件"]]) {
    const button = el("button", `nav-item${state.view === view ? " active" : ""}`);
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-current", state.view === view ? "page" : "false");
    button.textContent = label;
    button.addEventListener("click", () => setView(view));
    nav.appendChild(button);
  }

  const actions = el("div", "top-actions");
  const status = el("div", `scan-status ${state.data?.status === "scanning" ? "busy" : ""}`);
  status.append(el("span", "status-dot"), el("span", "", state.data?.status === "scanning"
    ? `${state.data.progress.scanned}/${state.data.progress.total}`
    : state.data?.error ? "扫描异常" : state.data?.lastScanAt ? `更新 ${formatDate(state.data.lastScanAt, true)}` : "本地数据"));
  const refresh = actionButton("刷新本地日志", "refresh", refreshData, "top-icon-button");
  refresh.disabled = state.data?.status === "scanning";
  const themeButton = el("button", "top-icon-button");
  themeButton.type = "button";
  themeButton.title = "切换明暗主题";
  themeButton.setAttribute("aria-label", "切换明暗主题");
  themeButton.append(icon("moon"));
  themeButton.addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme === "dark"
      || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "light" : "dark";
    localStorage.setItem("codex-usage-theme", document.documentElement.dataset.theme);
  });
  const local = el("span", "local-badge", "仅本机");
  actions.append(status, local, refresh, themeButton);
  header.append(brand, nav, actions);
  return header;
}

function renderPeriodControl() {
  const wrapper = el("div", "period-control");
  for (const [value, label] of [["1", "今天"], ["7", "7 天"], ["30", "30 天"], ["90", "90 天"], ["all", "累计"], ["custom", "自定义"]]) {
    const button = el("button", `period-button${state.range === value ? " active" : ""}`, label);
    button.type = "button";
    button.addEventListener("click", () => {
      if (value === "custom") {
        state.showCustomRange = !state.showCustomRange;
        render();
        return;
      }
      state.range = value;
      state.showCustomRange = false;
      localStorage.setItem("codex-usage-range", value);
      void Promise.all([load(), loadLimits()]);
    });
    wrapper.appendChild(button);
  }
  if (state.showCustomRange) wrapper.appendChild(renderCustomRange());
  return wrapper;
}

function renderCustomRange() {
  const panel = el("form", "custom-range");
  const fromLabel = el("label", "", "开始日期");
  const from = el("input");
  from.type = "date";
  from.required = true;
  from.value = state.customFrom;
  fromLabel.appendChild(from);
  const toLabel = el("label", "", "结束日期");
  const to = el("input");
  to.type = "date";
  to.required = true;
  to.value = state.customTo;
  toLabel.appendChild(to);
  const apply = el("button", "primary-button", "应用范围");
  apply.type = "submit";
  panel.append(fromLabel, toLabel, apply);
  panel.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!from.value || !to.value || from.value > to.value) {
      showToast("请选择有效的开始和结束日期");
      return;
    }
    state.customFrom = from.value;
    state.customTo = to.value;
    state.range = "custom";
    state.showCustomRange = false;
    localStorage.setItem("codex-usage-range", "custom");
    localStorage.setItem("codex-usage-from", from.value);
    localStorage.setItem("codex-usage-to", to.value);
    void Promise.all([load(), loadLimits()]);
  });
  return panel;
}

function renderPageHeader() {
  const meta = {
    overview: ["用量概览", "查看 Codex 的本地 token 趋势与构成"],
    projects: ["项目与会话", "按实际工作目录追踪每个项目与任务"],
    skills: ["Codex 组件", "查看已配置的插件、MCP 和技能，并从公开市场发现 Skill"],
  }[state.view];
  const header = el("header", "section-heading");
  const title = el("div");
  title.append(el("h1", "", meta[0]), el("p", "", meta[1]));
  header.appendChild(title);
  return header;
}

function legend(totals) {
  const node = el("div", "token-legend");
  for (const [name, label, value] of tokenParts(totals)) {
    const item = el("div", "legend-item");
    item.append(el("i", name), el("span", "", label), el("strong", "", formatTokens(value)));
    node.appendChild(item);
  }
  return node;
}

function renderTrend(data) {
  const card = el("section", "card trend-card");
  const head = el("div", "card-header");
  const heading = el("div");
  heading.append(el("h2", "", "用量趋势"), el("p", "", `${rangeLabel()} · 按天统计`));
  head.append(heading, el("span", "subtle-badge", `${data.daily.length} 个活跃日`));
  card.appendChild(head);
  const daily = (data.daily || []).slice(-90);
  if (!daily.length) {
    card.appendChild(emptyState("当前范围内还没有用量", "切换时间范围或点击刷新读取最新日志。"));
    return card;
  }
  const chart = el("div", "trend-chart");
  const max = Math.max(...daily.map((row) => Number(row.total_tokens || 0)), 1);
  for (const row of daily) {
    const column = el("div", "trend-column");
    const bar = el("div", "trend-bar");
    bar.style.height = `${Math.max(3, (Number(row.total_tokens || 0) / max) * 100)}%`;
    bar.title = `${row.day} · ${exactTokens(row.total_tokens)} tokens`;
    column.appendChild(bar);
    chart.appendChild(column);
  }
  card.appendChild(chart);
  const axis = el("div", "chart-axis");
  axis.append(el("span", "", daily[0].day), el("span", "", daily[daily.length - 1].day));
  card.appendChild(axis);
  return card;
}

function renderQuotaWindow(label, subtitle, value) {
  const row = el("article", "quota-window");
  const head = el("div", "quota-window-head");
  const title = el("div");
  title.append(el("strong", "", label), el("span", "", subtitle));
  const remaining = value?.remainingPercent;
  const amount = el("div", "quota-amount", remaining == null ? "--" : `${Math.round(remaining)}%`);
  head.append(title, amount);
  const caption = el("span", "quota-caption", remaining == null ? "本机暂未返回" : "剩余额度");
  const meter = el("div", "quota-meter");
  const fill = el("i");
  fill.style.width = `${remaining == null ? 0 : remaining}%`;
  meter.appendChild(fill);
  const footer = el("div", "quota-footer");
  const countdown = el("span", "quota-countdown", formatCountdown(value?.resetAt));
  if (value?.resetAt) countdown.dataset.resetAt = value.resetAt;
  footer.append(countdown, el("span", "", value?.resetAt ? formatDate(value.resetAt, true) : ""));
  row.append(head, caption, meter, footer);
  return row;
}

function renderQuotaPanel() {
  const section = el("section", "card quota-panel");
  const head = el("div", "quota-panel-head");
  const title = el("div");
  const sourceLabel = {
    "codex-rpc": "实时读取",
    "codex-rpc+cache": "实时读取 + 最近实时值补全",
    cache: "最近一次可信实时值",
    "codex-rpc+session": "实时读取 + 本地日志补全",
    "codex-rpc+cache+session": "实时读取 + 可信缓存和本地日志补全",
    "cache+session": "可信缓存 + 本地日志补全",
    session: "本地日志回退",
    unavailable: "暂未取得额度",
  }[state.limits?.source] || "本机额度";
  title.append(el("h2", "", "剩余额度"), el("p", "", state.limits
    ? `${state.limits.planType || "当前"} 计划 · ${sourceLabel}`
    : state.limitError || "正在读取本机 Codex 额度"));
  const controls = el("div", "quota-controls");
  const label = el("label", "", "自动刷新");
  const select = el("select", "quota-refresh-select");
  for (const [value, text] of [[5, "5 秒"], [15, "15 秒"], [30, "30 秒"], [60, "1 分钟"], [0, "手动"]]) {
    const option = el("option", "", text);
    option.value = String(value);
    option.selected = state.refreshSeconds === value;
    select.appendChild(option);
  }
  select.addEventListener("change", (event) => {
    state.refreshSeconds = Number(event.target.value);
    localStorage.setItem("codex-limit-refresh", String(state.refreshSeconds));
    scheduleLimitRefresh();
  });
  label.appendChild(select);
  const refresh = actionButton("立即刷新额度", "refresh", () => void loadLimits(true), "toolbar-button");
  refresh.appendChild(el("span", "", "立即刷新"));
  controls.append(label, refresh);
  head.append(title, controls);
  const windows = el("div", "quota-windows");
  windows.append(
    renderQuotaWindow("5 小时额度", "短周期使用窗口", state.limits?.fiveHour),
    renderQuotaWindow("7 天额度", "滚动周使用窗口", state.limits?.sevenDay),
  );
  section.append(head, windows);
  return section;
}

function renderOverview(data) {
  const page = el("div", "main-content overview-page");
  const layout = el("div", "overview-layout");
  const left = el("aside", "overview-left");
  const right = el("div", "overview-right");
  left.append(renderSummaryRail(data), renderQuotaPanel(), renderHeatmap(data), renderTrend(data));
  right.append(renderUsageHero(data), renderCostPanel(), renderDailyDetails(data));
  layout.append(left, right);
  page.append(layout);
  requestAnimationFrame(updateCountdowns);
  return page;
}

function renderSummaryRail(data) {
  const card = el("section", "card summary-rail");
  const daily = data.daily || [];
  const activeDays = daily.filter((row) => Number(row.total_tokens || 0) > 0).length;
  const average = activeDays ? Number(data.totals.total_tokens || 0) / activeDays : 0;
  const metrics = [
    [formatTokens(data.projectCount), "项目"],
    [formatTokens(data.sessionCount), "会话"],
    [String(activeDays), "活跃日"],
    [formatTokens(average), "日均"],
  ];
  const metricGrid = el("div", "summary-metrics");
  for (const [value, label] of metrics) {
    const metric = el("div", "summary-metric");
    metric.append(el("strong", "", value), el("span", "", label));
    metricGrid.appendChild(metric);
  }
  card.appendChild(metricGrid);

  const list = el("div", "summary-projects");
  (data.projects || []).slice(0, 3).forEach((project, index) => {
    const row = el("button", "summary-project-row");
    row.type = "button";
    const name = el("span", "summary-project-name", project.name);
    name.title = project.path || project.name;
    row.append(el("span", "rank-index", String(index + 1)), name, el("strong", "", formatTokens(project.totals.total_tokens)));
    row.addEventListener("click", () => {
      state.projectQuery = project.path;
      state.expanded.add(project.id);
      setView("projects");
    });
    list.appendChild(row);
  });
  if (!list.childElementCount) list.appendChild(emptyState("暂无项目", "完成一次 Codex 任务后会显示在这里。"));
  card.appendChild(list);

  const footer = el("div", "summary-footer");
  footer.append(el("span", "", rangeLabel()), el("span", "", `${activeDays} 个活跃日`));
  card.appendChild(footer);
  return card;
}

function renderCostPeriod(label, value, caption) {
  const item = el("article", "cost-period");
  item.append(
    el("span", "cost-period-label", label),
    el("strong", "", value ? formatMoney(value.totalUsd) : "--"),
    el("small", "", caption),
  );
  return item;
}

function renderQuotaMemory() {
  const history = state.quotaHistory;
  const current = history?.current;
  const previous = history?.previous;
  const section = el("section", "quota-memory");
  const head = el("div", "quota-memory-head");
  head.append(
    el("div", "", "7 天周期记忆"),
    el("span", "", `${history?.records?.length || 0} 个周期记录`),
  );
  section.appendChild(head);

  const grid = el("div", "quota-memory-grid");
  const previousCard = el("article", "quota-memory-card previous");
  previousCard.append(
    el("span", "quota-memory-label", "上个完整周期"),
    el("span", "quota-memory-period", previous
      ? `${new Date(previous.cycleFrom).toLocaleDateString("zh-CN")} – ${new Date(previous.resetAt).toLocaleDateString("zh-CN")}`
      : "尚无历史周期"),
    el("strong", "", previous?.spentUsd != null ? formatMoney(previous.spentUsd) : "--"),
    el("small", "", "本机实际 API 等价用量"),
    el("p", "", previous?.estimatedTotalUsd != null
      ? `上次记录的折算周总额 ≈ ${formatMoney(previous.estimatedTotalUsd)}${
          previous.lowerUsd != null && previous.upperUsd != null
            ? ` · 范围 ${formatMoney(previous.lowerUsd)}–${formatMoney(previous.upperUsd)}`
            : ""
        }`
      : "该周期未记录到有效百分比，暂无总额估算"),
  );

  const currentCard = el("article", "quota-memory-card current");
  const currentEstimate = current?.estimatedTotalUsd ?? history?.referenceTotalUsd;
  currentCard.append(
    el("span", "quota-memory-label", "当前周期"),
    el("span", "quota-memory-period", current
      ? `${new Date(current.cycleFrom).toLocaleDateString("zh-CN")} – ${new Date(current.resetAt).toLocaleDateString("zh-CN")}`
      : "等待额度周期"),
    el("strong", "", current?.spentUsd != null ? formatMoney(current.spentUsd) : "--"),
    el("small", "", `本机已用${current?.usedPercent != null ? ` · 官方 ${current.usedPercent}%` : ""}`),
    el("p", "", current?.estimatedTotalUsd != null
      ? `当前折算周总额 ≈ ${formatMoney(current.estimatedTotalUsd)}${
          current.lowerUsd != null && current.upperUsd != null
            ? ` · 范围 ${formatMoney(current.lowerUsd)}–${formatMoney(current.upperUsd)}`
            : ""
        }`
      : currentEstimate != null
        ? `当前为 0%/数据不足 · 上期参考 ≈ ${formatMoney(currentEstimate)}`
        : "开始产生有效用量后才可推算本周期总额"),
  );
  grid.append(previousCard, currentCard);
  section.appendChild(grid);
  if ((history?.records?.length || 0) > 2) {
    const detail = document.createElement("details");
    detail.className = "quota-memory-history";
    detail.appendChild(el("summary", "", "查看更早的周期记录"));
    const list = el("div", "quota-memory-list");
    for (const row of history.records.slice(2, 10)) {
      const item = el("div", "quota-memory-row");
      item.append(
        el("span", "", `${new Date(row.cycleFrom).toLocaleDateString("zh-CN")} – ${new Date(row.resetAt).toLocaleDateString("zh-CN")}`),
        el("span", "", `实际 ${row.spentUsd != null ? formatMoney(row.spentUsd) : "--"}`),
        el("strong", "", row.estimatedTotalUsd != null ? `估算 ${formatMoney(row.estimatedTotalUsd)}` : "未记录估算"),
      );
      list.appendChild(item);
    }
    detail.appendChild(list);
    section.appendChild(detail);
  }
  section.appendChild(el(
    "p",
    "quota-memory-note",
    "“实际用量”按完整周期日志精确统计；“折算周总额”是当时记录的 API 等价估算，不是官方现金额度。",
  ));
  return section;
}

function renderCostPanel() {
  const card = el("section", "card cost-panel");
  const costs = state.costs;
  const head = el("div", "cost-panel-head");
  const heading = el("div");
  heading.append(
    el("h2", "", "API 等价成本估算"),
    el("p", "", "本地 Token 按对应模型的 OpenAI 标准 API 单价换算"),
  );
  const headActions = el("div", "cost-head-actions");
  const currencySwitch = el("div", "currency-switch");
  for (const currency of ["USD", "CNY"]) {
    const button = el("button", state.costCurrency === currency ? "active" : "", currency);
    button.type = "button";
    button.disabled = currency === "CNY" && !Number(state.exchangeRate?.rate);
    button.title = button.disabled ? "暂未取得 ECB 美元兑人民币汇率" : `切换为 ${currency}`;
    button.addEventListener("click", () => {
      state.costCurrency = currency;
      localStorage.setItem("codex-cost-currency", currency);
      render();
    });
    currencySwitch.appendChild(button);
  }
  headActions.append(currencySwitch, el("span", "estimate-badge", "API 等价估算 · 非实际账单"));
  head.append(heading, headActions);
  card.appendChild(head);
  if (!costs) {
    card.appendChild(emptyState("正在计算成本用量", state.costError || "正在按模型和 Token 类型重新汇总。"));
    return card;
  }

  const cycle = el("div", "cost-cycle");
  const cycleCopy = el("div", "cost-cycle-copy");
  cycleCopy.append(
    el("span", "", "当前 7 天额度周期"),
    el("strong", "", costs.quotaCycle ? formatMoney(costs.quotaCycle.totalUsd) : "--"),
    el("small", "", costs.quotaCycle
      ? `周期起始日 ${costs.quotaCycle.from} · ${formatCountdown(costs.quotaCycle.resetAt)}后重算`
      : "暂未取得 7 天额度重置时间"),
  );
  const composition = costs.quotaCycle || costs.sevenDays;
  const weeklyUsed = Number(state.limits?.sevenDay?.usedPercent);
  const weeklyEquivalent = costs.weeklyEquivalent;
  const split = el("div", "cost-composition");
  split.append(
    el("span", "", `本机折算周总额 ${weeklyEquivalent ? `≈ ${formatMoney(weeklyEquivalent.totalUsd)}` : "--"}`),
    el("span", "", weeklyEquivalent
      ? `取整范围 ${formatMoney(weeklyEquivalent.lowerUsd)}–${formatMoney(weeklyEquivalent.upperUsd)} · 有限可信`
      : "折算范围暂不可用"),
    el("span", "", weeklyUsed >= 0
      ? `官方额度 已用 ${weeklyUsed.toFixed(1).replace(/\.0$/, "")}% · 剩余 ${Math.max(0, 100 - weeklyUsed).toFixed(1).replace(/\.0$/, "")}%`
      : "官方额度暂不可用"),
    el("span", "", `输入 ${formatMoney(composition?.inputUsd, true)}`),
    el("span", "", `缓存 ${formatMoney((composition?.cachedInputUsd || 0) + (composition?.cacheWriteUsd || 0), true)}`),
    el("span", "", `输出 ${formatMoney(composition?.outputUsd, true)}`),
  );
  cycle.append(cycleCopy, split);
  card.appendChild(cycle);
  card.appendChild(renderQuotaMemory());

  const periods = el("div", "cost-periods");
  periods.append(
    renderCostPeriod("近 7 天", costs.sevenDays, `${costs.sevenDays?.from || "--"} 至今`),
    renderCostPeriod("近 30 天", costs.thirtyDays, `${costs.thirtyDays?.from || "--"} 至今`),
    renderCostPeriod("近 90 天", costs.ninetyDays, `${costs.ninetyDays?.from || "--"} 至今`),
    renderCostPeriod("累计估算", costs.allTime, `${formatTokens(costs.allTime?.pricedTokens)} 已定价 token`),
  );
  card.appendChild(periods);

  const detail = document.createElement("details");
  detail.className = "cost-detail";
  const summary = el("summary", "", "查看当前范围的模型费用");
  detail.appendChild(summary);
  const modelList = el("div", "cost-model-list");
  for (const row of costs.selected?.byModel || []) {
    const item = el("div", "cost-model-row");
    item.append(
      el("span", "", row.model),
      el("small", "", row.supported ? formatTokens(row.pricedTokens) : `${formatTokens(row.unpricedTokens)} 未定价 token`),
      el("strong", "", row.supported ? formatMoney(row.totalUsd) : "--"),
    );
    modelList.appendChild(item);
  }
  if (!modelList.childElementCount) modelList.appendChild(el("span", "cost-empty", "当前范围没有可计算用量"));
  detail.appendChild(modelList);
  card.appendChild(detail);

  const note = el("div", "cost-note");
  note.append(
    icon("sparkles", 14),
    el("span", "", `本机折算周总额 = 当前额度周期内的本机 API 等价成本 ÷ 官方已用百分比；范围仅反映官方百分比取整误差。它不是官方现金额度，跨设备、云端任务、模型组合和 Fast 模式会造成额外偏差。${costs.pricing.note} 单价更新：${costs.pricing.asOf}${
      state.costCurrency === "CNY" && state.exchangeRate?.asOf
        ? ` · ECB USD/CNY ${Number(state.exchangeRate.rate).toFixed(4)}（${state.exchangeRate.asOf}）`
        : ""
    }`),
  );
  card.appendChild(note);
  return card;
}

function renderHeatmap(data) {
  const card = el("section", "card heatmap-card");
  const head = el("div", "plain-card-head");
  head.append(el("h2", "", "活动热力图"), el("span", "", "完整日期 · 本地时区"));
  card.appendChild(head);
  const daily = data.daily || [];
  if (!daily.length) {
    card.appendChild(emptyState("暂无活动", "当前时间范围内没有 Codex 用量。"));
    return card;
  }
  const values = new Map(daily.map((row) => [row.day, Number(row.total_tokens || 0)]));
  const today = new Date();
  let first;
  let last = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (state.range === "custom" && state.customFrom && state.customTo) {
    first = new Date(`${state.customFrom}T00:00:00`);
    last = new Date(`${state.customTo}T00:00:00`);
  } else if (state.range === "all") {
    first = new Date(`${daily[0].day}T00:00:00`);
    const yearAgo = new Date(last);
    yearAgo.setDate(yearAgo.getDate() - 364);
    if (first < yearAgo) first = yearAgo;
  } else {
    first = new Date(last);
    first.setDate(first.getDate() - Math.max(0, Number(state.range || 30) - 1));
  }
  const start = new Date(first);
  start.setDate(start.getDate() - start.getDay());
  const end = new Date(last);
  end.setDate(end.getDate() + (6 - end.getDay()));
  const max = Math.max(...values.values(), 1);
  const shell = el("div", "heatmap-shell");
  const labels = el("div", "heatmap-labels");
  for (const label of ["日", "一", "二", "三", "四", "五", "六"]) labels.appendChild(el("span", "", label));
  const scroller = el("div", "heatmap-scroll");
  const weeks = Math.ceil((end - start) / 86_400_000 / 7) + 1;
  const months = el("div", "heatmap-months");
  months.style.gridTemplateColumns = `repeat(${weeks}, 12px)`;
  let previousMonth = -1;
  for (let week = 0; week < weeks; week += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + week * 7);
    const month = date.getMonth();
    months.appendChild(el("span", "", month !== previousMonth ? `${month + 1}月` : ""));
    previousMonth = month;
  }
  const grid = el("div", "heatmap-grid");
  grid.style.gridTemplateColumns = `repeat(${weeks}, 12px)`;
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const key = localDay(cursor);
    const value = values.get(key) || 0;
    const ratio = value / max;
    const level = value === 0 ? 0 : ratio < .2 ? 1 : ratio < .45 ? 2 : ratio < .7 ? 3 : 4;
    const cell = el("span", `heatmap-cell level-${level}`);
    cell.title = `${key} · ${exactTokens(value)} tokens`;
    grid.appendChild(cell);
  }
  scroller.append(months, grid);
  shell.append(labels, scroller);
  card.appendChild(shell);
  const legendNode = el("div", "heatmap-legend");
  const active = Array.from(values.values()).filter((value) => value > 0).length;
  legendNode.append(el("span", "heatmap-summary", `显示 ${Math.min(365, Math.max(1, Math.round((last - first) / 86_400_000) + 1))} 天 · ${active} 个活跃日`), el("span", "", "少"));
  for (let level = 0; level <= 4; level += 1) legendNode.appendChild(el("i", `heatmap-cell level-${level}`));
  legendNode.appendChild(el("span", "", "多"));
  card.appendChild(legendNode);
  return card;
}

function renderUsageHero(data) {
  const card = el("section", "card usage-hero");
  const top = el("div", "hero-toolbar");
  top.appendChild(renderPeriodControl());
  const hint = el("span", "hero-range", rangeLabel());
  top.appendChild(hint);
  card.appendChild(top);
  card.appendChild(el("div", "hero-label", "TOTAL TOKENS"));
  const total = el("div", "hero-total", exactTokens(data.totals.total_tokens));
  total.title = `${exactTokens(data.totals.total_tokens)} tokens`;
  card.append(total, tokenTrack(data.totals));
  const breakdown = el("div", "hero-breakdown");
  for (const [name, label, value] of tokenParts(data.totals)) {
    const item = el("div", "breakdown-item");
    const itemHead = el("div", "breakdown-head");
    itemHead.append(el("i", name), el("span", "", label));
    item.append(itemHead, el("strong", "", formatTokens(value)), el("small", "", `${Math.round(value / Math.max(1, data.totals.total_tokens) * 1000) / 10}%`));
    breakdown.appendChild(item);
  }
  card.appendChild(breakdown);
  return card;
}

function renderDailyDetails(data) {
  const card = el("section", "card details-card");
  const tabs = el("div", "detail-tabs");
  tabs.appendChild(el("button", "detail-tab active", "每日明细"));
  const projects = el("button", "detail-tab", "项目用量");
  projects.type = "button";
  projects.addEventListener("click", () => setView("projects"));
  tabs.appendChild(projects);
  card.appendChild(tabs);
  const rows = (data.daily || []).slice().reverse().slice(0, 31);
  if (!rows.length) {
    card.appendChild(emptyState("暂无每日明细", "当前时间范围内没有 Codex 用量。"));
    return card;
  }
  const wrap = el("div", "data-table-wrap");
  const table = el("table", "data-table");
  const thead = el("thead");
  const headRow = el("tr");
  for (const label of ["日期", "总计", "输入", "输出", "缓存", "推理", "API 估算"]) headRow.appendChild(el("th", "", label));
  thead.appendChild(headRow);
  const tbody = el("tbody");
  const dailyCosts = new Map((state.costs?.selected?.daily || []).map((row) => [row.day, row]));
  for (const row of rows) {
    const tr = el("tr");
    const cache = Number(row.cached_input_tokens || 0) + Number(row.cache_creation_input_tokens || 0);
    const values = [row.day, row.total_tokens, row.input_tokens, row.output_tokens, cache, row.reasoning_output_tokens];
    values.forEach((value, index) => tr.appendChild(el("td", index === 0 ? "table-date" : "table-number", index === 0 ? String(value) : exactTokens(value))));
    const cost = dailyCosts.get(row.day);
    tr.appendChild(el("td", "table-number table-cost", cost ? formatUsd(cost.totalUsd, true) : "--"));
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
  wrap.appendChild(table);
  card.appendChild(wrap);
  return card;
}

function renderTopProjects(data) {
  const card = el("section", "card top-projects");
  const head = el("div", "card-header");
  const title = el("div");
  title.append(el("h2", "", "高用量项目"), el("p", "", "当前范围内按 token 排序"));
  const more = el("button", "text-button", "查看全部");
  more.type = "button";
  more.addEventListener("click", () => setView("projects"));
  head.append(title, more);
  card.appendChild(head);
  if (!(data.projects || []).length) {
    card.appendChild(emptyState("暂无项目", "完成一次 Codex 任务后会显示在这里。"));
    return card;
  }
  const max = Math.max(...data.projects.map((project) => project.totals.total_tokens), 1);
  const list = el("div", "rank-list");
  data.projects.slice(0, 6).forEach((project, index) => {
    const row = el("button", "rank-row");
    row.type = "button";
    row.append(el("span", "rank-index", String(index + 1)));
    const copy = el("span", "rank-copy");
    copy.append(el("strong", "", project.name), el("small", "", project.path));
    const meter = el("span", "rank-meter");
    const fill = el("i");
    fill.style.width = `${Math.max(2, project.totals.total_tokens / max * 100)}%`;
    meter.appendChild(fill);
    row.append(copy, meter, el("strong", "rank-total", formatTokens(project.totals.total_tokens)));
    row.addEventListener("click", () => {
      state.projectQuery = project.path;
      state.expanded.add(project.id);
      setView("projects");
    });
    list.appendChild(row);
  });
  card.appendChild(list);
  return card;
}

function renderActivity(data) {
  const card = el("section", "card activity-card");
  const head = el("div", "card-header compact");
  const title = el("div");
  title.append(el("h2", "", "本地数据"), el("p", "", "统计状态与口径"));
  head.appendChild(title);
  card.appendChild(head);
  const items = [
    ["clock", "最近扫描", data.lastScanAt ? formatDate(data.lastScanAt, true) : "等待首次扫描"],
    ["file", "会话记录", `${data.sessionCount} 个唯一 rollout`],
    ["folder", "工作目录", `${data.projectCount} 个真实 cwd`],
    ["check", "数据边界", "仅在本机处理"],
  ];
  const list = el("div", "activity-list");
  for (const [iconName, label, value] of items) {
    const row = el("div", "activity-row");
    row.append(icon(iconName, 17));
    const copy = el("div");
    copy.append(el("span", "", label), el("strong", "", value));
    row.appendChild(copy);
    list.appendChild(row);
  }
  card.appendChild(list);
  return card;
}

function filteredProjects(data) {
  const query = state.projectQuery.trim().toLocaleLowerCase("zh-CN");
  const projects = (data.projects || []).filter((project) => !query
    || project.name.toLocaleLowerCase("zh-CN").includes(query)
    || project.path.toLocaleLowerCase("zh-CN").includes(query)
    || project.sessions.some((session) => session.title.toLocaleLowerCase("zh-CN").includes(query)
      || session.id.toLocaleLowerCase("zh-CN").includes(query)));
  return projects.sort((a, b) => {
    if (state.sort === "name") return a.name.localeCompare(b.name, "zh-CN");
    if (state.sort === "recent") return String(b.sessions[0]?.updatedAt || "").localeCompare(String(a.sessions[0]?.updatedAt || ""));
    return b.totals.total_tokens - a.totals.total_tokens;
  });
}

function renderSearch(value, placeholder, onInput) {
  const label = el("label", "search-field");
  label.appendChild(icon("search"));
  const input = el("input");
  input.type = "search";
  input.value = value;
  input.placeholder = placeholder;
  input.setAttribute("aria-label", placeholder);
  input.addEventListener("input", (event) => onInput(event.target.value));
  label.appendChild(input);
  return label;
}

function renderProjectToolbar(data) {
  const tools = el("div", "project-toolbar card");
  tools.appendChild(renderSearch(state.projectQuery, "搜索项目、路径、标题或会话 ID", (value) => {
    state.projectQuery = value;
    render();
    requestAnimationFrame(() => document.querySelector(".search-field input")?.focus());
  }));
  const select = el("select", "sort-select");
  select.setAttribute("aria-label", "项目排序方式");
  for (const [value, label] of [["usage", "按用量"], ["recent", "按最近更新"], ["name", "按名称"]]) {
    const option = el("option", "", label);
    option.value = value;
    option.selected = state.sort === value;
    select.appendChild(option);
  }
  select.addEventListener("change", (event) => { state.sort = event.target.value; render(); });
  const expand = actionButton("展开或收起全部项目", "folder", () => {
    const projects = filteredProjects(data);
    const allOpen = projects.length > 0 && projects.every((project) => state.expanded.has(project.id));
    for (const project of projects) allOpen ? state.expanded.delete(project.id) : state.expanded.add(project.id);
    render();
  }, "toolbar-button");
  expand.appendChild(el("span", "", "全部展开"));
  const csv = actionButton("导出会话 CSV", "download", exportCsv, "toolbar-button");
  csv.appendChild(el("span", "", "导出 CSV"));
  const json = actionButton("导出完整 JSON", "download", exportJson, "toolbar-button secondary");
  json.appendChild(el("span", "", "JSON"));
  tools.append(select, expand, csv, json);
  return tools;
}

function renderProject(project) {
  const open = state.expanded.has(project.id);
  const article = el("article", `project-group${open ? " open" : ""}`);
  const header = el("div", "project-row");
  const toggle = el("button", "project-toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-label", `${open ? "收起" : "展开"}${project.name}`);
  toggle.append(icon("chevron"), icon("folder", 20));
  const copy = el("div", "project-copy");
  const projectName = el("strong", "", project.name);
  const projectPath = el("span", "", project.path);
  projectName.title = project.name;
  projectPath.title = project.path;
  copy.append(projectName, projectPath);
  toggle.appendChild(copy);
  toggle.addEventListener("click", () => {
    open ? state.expanded.delete(project.id) : state.expanded.add(project.id);
    render();
  });
  const allTime = project.sessions.reduce((sum, session) => sum + Number(session.allTimeTotal || 0), 0);
  const stats = el("div", "project-stats");
  stats.append(el("span", "count-badge", `${project.sessions.length} 个会话`));
  const totals = el("div", "project-totals");
  totals.append(el("strong", "", formatTokens(project.totals.total_tokens)), el("small", "", state.range === "all" ? "累计 token" : `范围内 · 累计 ${formatTokens(allTime)}`));
  stats.appendChild(totals);
  const actions = el("div", "row-actions");
  actions.append(
    actionButton("复制项目路径", "copy", (event) => { event.stopPropagation(); void copyText(project.path, "项目路径已复制"); }),
    actionButton("在资源管理器中打开", "external", (event) => { event.stopPropagation(); openFolder(project.path); }),
  );
  header.append(toggle, stats, actions);
  article.appendChild(header);

  if (open) {
    const sessions = el("div", "session-list");
    for (const session of project.sessions) sessions.appendChild(renderSession(session));
    article.appendChild(sessions);
  }
  return article;
}

function renderSession(session) {
  const row = el("div", "session-row");
  const fileMark = el("span", "session-file");
  fileMark.appendChild(icon("file", 17));
  const copy = el("div", "session-copy");
  const sessionTitle = el("strong", "", session.title || "未命名会话");
  sessionTitle.title = session.title || "未命名会话";
  copy.append(sessionTitle);
  const shortId = session.id.length > 18 ? `${session.id.slice(0, 8)}…${session.id.slice(-6)}` : session.id;
  const sessionMeta = el("span", "", `${session.model || "unknown"} · ${shortId} · ${session.turnCount || 0} 轮 · ${formatDate(session.updatedAt, true)}`);
  sessionMeta.title = `${session.model || "unknown"} · ${session.id} · ${session.turnCount || 0} 轮 · ${formatDate(session.updatedAt, true)}`;
  copy.append(sessionMeta);
  const usage = el("div", "session-total");
  usage.append(el("strong", "", formatTokens(session.totals.total_tokens)), el("small", "", state.range === "all" ? "累计" : `范围内 / 累计 ${formatTokens(session.allTimeTotal)}`));
  const actions = el("div", "row-actions");
  actions.append(
    actionButton("继续这个 Codex 任务", "play", () => void resumeSession(session.resumeId || session.id)),
    actionButton("复制会话 ID", "copy", () => void copyText(session.id, "会话 ID 已复制")),
    actionButton("复制工作目录", "folder", () => void copyText(session.cwd, "工作目录已复制")),
    actionButton("打开工作目录", "external", () => openFolder(session.cwd)),
    actionButton("移入本地回收站", "trash", () => void deleteSession(session.id, session.title), "icon-action danger-action"),
  );
  row.append(fileMark, copy, usage, actions);
  return row;
}

function renderProjects(data) {
  const page = el("div", "main-content section-page");
  page.append(renderPageHeader(), renderPeriodControl(), renderProjectToolbar(data));
  const projects = filteredProjects(data);
  const card = el("section", "card project-browser");
  const head = el("div", "list-summary");
  head.append(el("strong", "", `${projects.length} 个项目`), el("span", "", `${projects.reduce((sum, project) => sum + project.sessions.length, 0)} 个会话 · ${rangeLabel()}`));
  card.appendChild(head);
  if (!projects.length) {
    card.appendChild(emptyState(state.projectQuery ? "没有匹配结果" : "暂无项目", state.projectQuery ? "尝试搜索文件夹名称、路径或会话标题。" : "完成一次 Codex 任务后会显示在这里。"));
  } else {
    for (const project of projects) card.appendChild(renderProject(project));
  }
  page.appendChild(card);
  return page;
}

function renderSkillTabs() {
  const tabs = el("div", "skill-tabs");
  const counts = state.components?.counts || {};
  for (const [value, label, count] of [
    ["plugins", "插件", counts.plugins],
    ["mcp", "MCP", counts.mcp],
    ["skills", "技能", counts.skills],
    ["market", "在线市场", null],
  ]) {
    const text = Number.isFinite(count) ? `${label} ${count}` : label;
    const button = el("button", `skill-tab${state.skillTab === value ? " active" : ""}`, text);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(state.skillTab === value));
    button.addEventListener("click", () => {
      state.skillTab = value;
      localStorage.setItem("codex-skill-tab", value);
      render();
      if (value === "market" && state.marketFeedStatus === "idle") void loadMarketFeed();
      if (value !== "market" && state.componentStatus === "idle") void loadComponents();
    });
    tabs.appendChild(button);
  }
  tabs.setAttribute("role", "tablist");
  return tabs;
}

function renderComponentNotice(page, title, description, iconName = "sparkles") {
  const notice = el("div", "estimate-notice");
  notice.append(icon(iconName));
  const copy = el("div");
  copy.append(el("strong", "", title), el("span", "", description));
  notice.appendChild(copy);
  page.appendChild(notice);
}

function renderComponentToolbar(page, placeholder) {
  const tools = el("div", "skills-toolbar card");
  tools.appendChild(renderSearch(state.skillQuery, placeholder, (value) => {
    state.skillQuery = value;
    render();
    requestAnimationFrame(() => document.querySelector(".search-field input")?.focus());
  }));
  const refresh = actionButton("重新扫描 Codex 组件", "refresh", () => void loadComponents(true), "toolbar-button component-refresh");
  refresh.disabled = state.componentStatus === "loading" || state.componentStatus === "refreshing";
  refresh.appendChild(el("span", "", state.componentStatus === "refreshing" ? "扫描中" : "重新扫描"));
  tools.appendChild(refresh);
  page.appendChild(tools);
}

function componentStatus(enabled) {
  return el("span", `component-status${enabled ? " enabled" : " disabled"}`, enabled ? "已启用" : "已停用");
}

function renderPlugins(page) {
  renderComponentNotice(page, "插件清单来自 Codex 配置", "这里只读取配置和插件清单，不会修改启用状态，也不会执行插件代码。", "plug");
  renderComponentToolbar(page, "搜索插件名称、来源或功能");
  const query = state.skillQuery.trim().toLocaleLowerCase("zh-CN");
  const plugins = (state.components?.plugins || []).filter((plugin) => !query
    || [plugin.displayName, plugin.id, plugin.description, plugin.source].some((value) => String(value || "").toLocaleLowerCase("zh-CN").includes(query)));
  if (!plugins.length) {
    page.appendChild(emptyState(query ? "没有匹配的插件" : "没有已配置插件", query ? "尝试搜索插件名称或来源。" : "Codex config.toml 中没有插件配置。", true));
    return;
  }
  const list = el("section", "card skills-list component-list");
  const summary = el("div", "list-summary");
  summary.append(el("strong", "", `${plugins.length} 个插件`), el("span", "", `${plugins.filter((plugin) => plugin.enabled).length} 个已启用 · config.toml`));
  list.appendChild(summary);
  for (const plugin of plugins) {
    const row = el("article", "skill-row component-row");
    const mark = el("span", "skill-icon component-icon", "P");
    const copy = el("div", "skill-row-copy");
    const name = el("h2", "", plugin.displayName);
    name.title = plugin.id;
    const description = el("p", "component-description", plugin.description);
    description.title = plugin.description;
    const meta = el("div", "component-meta");
    meta.append(el("span", "", plugin.source), el("span", "", `v${plugin.version}`));
    for (const capability of plugin.capabilities || []) meta.appendChild(el("span", "", capability));
    copy.append(name, description, meta);
    row.append(mark, copy, componentStatus(plugin.enabled));
    list.appendChild(row);
  }
  page.appendChild(list);
}

function renderMcpServers(page) {
  renderComponentNotice(page, "MCP 仅展示非敏感信息", "程序只读取名称、传输方式和启用状态，不展示命令参数、环境变量、token 或密钥。", "server");
  renderComponentToolbar(page, "搜索 MCP 名称或传输方式");
  const query = state.skillQuery.trim().toLocaleLowerCase("zh-CN");
  const servers = (state.components?.mcpServers || []).filter((server) => !query
    || [server.name, server.transport, server.detail].some((value) => String(value || "").toLocaleLowerCase("zh-CN").includes(query)));
  if (!servers.length) {
    page.appendChild(emptyState(query ? "没有匹配的 MCP" : "没有 MCP 配置", query ? "尝试搜索 MCP 名称或传输方式。" : "Codex config.toml 中没有 MCP Server。", true));
    return;
  }
  const list = el("section", "card skills-list component-list");
  const summary = el("div", "list-summary");
  summary.append(el("strong", "", `${servers.length} 个 MCP`), el("span", "", `${servers.filter((server) => server.enabled).length} 个已启用 · 敏感字段已隐藏`));
  list.appendChild(summary);
  for (const server of servers) {
    const row = el("article", "skill-row component-row mcp-row");
    const mark = el("span", "skill-icon component-icon", "M");
    const copy = el("div", "skill-row-copy");
    const name = el("h2", "", server.name);
    name.title = server.name;
    const description = el("p", "component-description", `${server.transport} · ${server.detail}`);
    const meta = el("div", "component-meta");
    meta.append(el("span", "", server.source));
    copy.append(name, description, meta);
    row.append(mark, copy, componentStatus(server.enabled));
    list.appendChild(row);
  }
  page.appendChild(list);
}

function renderLocalSkills(page, data) {
  page.appendChild(renderPeriodControl());
  renderComponentNotice(page, "已安装 Skill 与用量合并展示", "Skill 清单来自 Codex；调用次数来自本地日志，token 按相关轮次估算，不等同于平台计费明细。");
  renderComponentToolbar(page, "搜索已安装 Skill 名称、说明或来源");
  const usageByName = new Map((data.skills || []).map((skill) => [skill.name.toLocaleLowerCase("en-US"), skill]));
  const installedNames = new Set();
  const skills = (state.components?.skills || []).map((skill) => {
    const key = skill.name.toLocaleLowerCase("en-US");
    installedNames.add(key);
    const usage = usageByName.get(key);
    return { ...skill, calls: usage?.calls || 0, totals: usage?.totals || { total_tokens: 0 }, installed: true };
  });
  for (const usage of data.skills || []) {
    if (!installedNames.has(usage.name.toLocaleLowerCase("en-US"))) {
      skills.push({ name: usage.name, description: "历史会话中检测到，但当前 Skill 清单中不存在", source: "历史记录", calls: usage.calls, totals: usage.totals, installed: false });
    }
  }
  const query = state.skillQuery.trim().toLocaleLowerCase("zh-CN");
  const filtered = skills.filter((skill) => !query
    || [skill.name, skill.description, skill.source, skill.pluginId].some((value) => String(value || "").toLocaleLowerCase("zh-CN").includes(query)))
    .sort((a, b) => Number(b.totals.total_tokens || 0) - Number(a.totals.total_tokens || 0) || a.name.localeCompare(b.name, "zh-CN"));
  if (!filtered.length) {
    page.appendChild(emptyState(query ? "没有匹配的 Skill" : "没有检测到 Skill", query ? "尝试搜索名称、说明或来源。" : "Codex Skill 目录中没有有效的 SKILL.md。", true));
    return;
  }
  const list = el("section", "card skills-list component-list");
  const summary = el("div", "list-summary");
  const used = skills.filter((skill) => Number(skill.totals.total_tokens || 0) > 0).length;
  const installed = skills.filter((skill) => skill.installed).length;
  const historical = skills.length - installed;
  summary.append(
    el("strong", "", query ? `${filtered.length} 个匹配结果` : `${installed} 个已安装 Skill`),
    el("span", "", `${historical} 条历史调用 · ${used} 个有用量 · ${rangeLabel()}`),
  );
  list.appendChild(summary);
  const max = Math.max(...filtered.map((skill) => Number(skill.totals.total_tokens || 0)), 1);
  for (const skill of filtered) {
    const tokens = Number(skill.totals.total_tokens || 0);
    const row = el("article", "skill-row component-row inventory-skill-row");
    const mark = el("span", "skill-icon component-icon", "S");
    const copy = el("div", "skill-row-copy");
    const name = el("h2", "", skill.name);
    name.title = skill.name;
    const description = el("p", "component-description", skill.description);
    description.title = skill.description;
    const meta = el("div", "component-meta");
    meta.append(el("span", "", skill.pluginId ? `${skill.source} · ${skill.pluginId}` : skill.source));
    if (skill.calls) meta.appendChild(el("span", "", `约 ${skill.calls} 次调用`));
    copy.append(name, description, meta);
    if (tokens > 0) {
      const meter = el("div", "skill-meter");
      const fill = el("i");
      fill.style.width = `${Math.max(2, tokens / max * 100)}%`;
      meter.appendChild(fill);
      copy.appendChild(meter);
    }
    const usage = el("div", "skill-row-usage");
    const total = el("strong", "", tokens > 0 ? formatTokens(tokens) : "--");
    total.title = tokens > 0 ? `${exactTokens(tokens)} estimated tokens` : "当前范围内没有调用";
    usage.append(total, el("span", "", tokens > 0 ? "估算 token" : "未检测到用量"));
    row.append(mark, copy, usage);
    list.appendChild(row);
  }
  page.appendChild(list);
}

async function searchMarketSkills() {
  const query = state.marketQuery.trim();
  if (query.length < 2) {
    showToast("请至少输入 2 个字符");
    return;
  }
  state.marketStatus = "loading";
  state.marketError = "";
  render();
  try {
    const response = await fetch(`/api/skills/search?q=${encodeURIComponent(query)}`, { cache: "no-store" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    state.marketResults = value.items || [];
    state.marketStatus = "ready";
  } catch (error) {
    state.marketStatus = "error";
    state.marketError = error.message;
  }
  render();
}

async function loadMarketFeed(force = false) {
  if (state.marketFeedStatus === "loading" || state.marketFeedStatus === "refreshing") return;
  state.marketFeedStatus = state.marketFeed ? "refreshing" : "loading";
  state.marketFeedError = "";
  if (state.data && state.view === "skills" && state.skillTab === "market") render();
  try {
    const response = await fetch(`/api/skills/feed${force ? "?refresh=1" : ""}`, { cache: "no-store" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    state.marketFeed = value;
    state.marketFeedStatus = "ready";
  } catch (error) {
    state.marketFeedStatus = "error";
    state.marketFeedError = error.message;
  }
  if (state.data && state.view === "skills" && state.skillTab === "market") render();
}

function renderMarketRow(skill, metric, metricLabel, fallbackRank, useSourceRank = true) {
  const row = el("article", "skill-row market-row");
  const rank = Number(useSourceRank ? skill.rank || fallbackRank : fallbackRank || skill.rank || 0);
  const mark = el("span", "skill-icon market-rank", rank ? String(rank) : "S");
  const copy = el("div", "skill-row-copy");
  const skillName = el("h2", "", skill.name);
  const skillSource = el("span", "market-source", `${skill.source} · ${skill.provider || "在线目录"}`);
  skillName.title = skill.name;
  skillSource.title = `${skill.source} · ${skill.provider || "在线目录"}`;
  copy.append(skillName, skillSource);
  if (skill.description) copy.appendChild(el("p", "market-description", skill.description));
  const usage = el("div", "skill-row-usage market-metric");
  const value = Number(skill[metric] || 0);
  const amount = el("strong", "", formatCount(value));
  amount.title = Math.round(value).toLocaleString("zh-CN");
  usage.append(amount, el("span", "", metricLabel));
  if (metric === "hourlyInstalls" && Number(skill.change || 0)) {
    const change = Number(skill.change || 0);
    usage.appendChild(el("span", `market-change ${change > 0 ? "positive" : "negative"}`, `${change > 0 ? "+" : ""}${formatCount(change)}`));
  }
  const actions = el("div", "market-actions");
  const view = actionButton("查看详情", "external", () => openExternal(skill.url), "toolbar-button");
  view.appendChild(el("span", "", "查看详情"));
  const install = actionButton("复制 Codex 全局安装命令", "copy", () => void copyText(skill.installCommand, "Codex 安装命令已复制"), "toolbar-button");
  install.appendChild(el("span", "", "复制命令"));
  actions.append(view, install);
  row.append(mark, copy, usage, actions);
  return row;
}

function renderMarketSearchResults(page) {
  if (state.marketStatus === "idle") return;
  if (state.marketStatus === "loading") {
    page.appendChild(emptyState("正在搜索", "正在连接 skills.sh 公开目录。", true));
    return;
  }
  if (state.marketStatus === "error") {
    page.appendChild(emptyState("搜索失败", state.marketError, true));
    return;
  }
  if (!state.marketResults.length) {
    page.appendChild(emptyState("没有匹配结果", "换一个更通用的英文关键词再试。", true));
    return;
  }
  const list = el("section", "card skills-list market-list market-search-results");
  const summary = el("div", "list-summary");
  summary.append(el("strong", "", `${state.marketResults.length} 个搜索结果`), el("span", "", `关键词：${state.marketQuery.trim()} · skills.sh`));
  list.appendChild(summary);
  state.marketResults.forEach((skill, index) => list.appendChild(renderMarketRow(skill, "installs", "总安装", index + 1)));
  page.appendChild(list);
}

function renderMarketSources(section, feed) {
  const block = el("div", "market-source-block");
  const intro = el("div", "market-source-intro");
  intro.append(el("strong", "", "数据来源与可信度"), el("span", "", feed.methodology || "不同平台指标不可直接比较。"));
  block.appendChild(intro);
  const grid = el("div", "market-source-grid");
  for (const source of feed.sources || []) {
    const card = el("article", "market-source-card");
    const head = el("div", "market-source-head");
    const status = el("span", `market-source-status ${source.status === "online" ? "online" : "error"}`, source.status === "online" ? "可用" : "暂不可用");
    head.append(el("strong", "", source.name), status);
    const scope = el("span", "market-source-scope", source.scope || "公开目录");
    const facts = el("div", "market-source-facts");
    facts.append(el("span", "", `指标：${source.metric || "来源数据"}`), el("span", "", `可信度：${source.confidence || "中"}`));
    const freshness = el("span", "market-source-freshness", source.freshness || "更新时间未提供");
    const note = el("p", "", source.note || "请在安装前检查来源和代码。");
    const open = actionButton(`打开 ${source.name}`, "external", () => openExternal(source.url), "toolbar-button market-source-link");
    open.appendChild(el("span", "", "访问来源"));
    card.append(head, scope, facts, freshness, note, open);
    grid.appendChild(card);
  }
  block.appendChild(grid);
  section.appendChild(block);
}

function renderMarketDiscovery(page) {
  const section = el("section", "card skills-list market-discovery");
  const header = el("div", "market-discovery-header");
  const heading = el("div", "market-discovery-title");
  const status = state.marketFeedStatus === "refreshing" ? "正在更新"
    : state.marketFeed?.fetchedAt ? `${state.marketFeed.stale ? "部分来源缓存" : "在线数据"} · ${formatDate(state.marketFeed.fetchedAt, true)}`
      : "skills.sh + SkillsMP + EverythingSkill";
  heading.append(el("h2", "", "推荐与榜单"), el("p", "", status));
  const refresh = actionButton("刷新推荐与榜单", "refresh", () => void loadMarketFeed(true), "toolbar-button market-refresh");
  refresh.disabled = state.marketFeedStatus === "loading" || state.marketFeedStatus === "refreshing";
  refresh.appendChild(el("span", "", state.marketFeedStatus === "refreshing" ? "更新中" : "刷新榜单"));
  header.append(heading, refresh);
  section.appendChild(header);

  const tabs = el("div", "market-feed-tabs");
  tabs.setAttribute("role", "tablist");
  for (const [key, config] of Object.entries(MARKET_SECTIONS)) {
    const button = el("button", `market-feed-tab${state.marketSection === key ? " active" : ""}`, config.label);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(state.marketSection === key));
    button.addEventListener("click", () => {
      state.marketSection = key;
      localStorage.setItem("codex-market-section", key);
      render();
    });
    tabs.appendChild(button);
  }
  section.appendChild(tabs);

  if (!state.marketFeed && state.marketFeedStatus === "loading") {
    section.appendChild(emptyState("正在读取推荐与榜单", "首次加载需要连接两个公开 Skill 目录。"));
    page.appendChild(section);
    return;
  }
  if (!state.marketFeed && state.marketFeedStatus === "error") {
    section.appendChild(emptyState("榜单读取失败", state.marketFeedError));
    page.appendChild(section);
    return;
  }
  if (!state.marketFeed) {
    section.appendChild(emptyState("尚未读取榜单", "点击刷新榜单获取在线数据。"));
    page.appendChild(section);
    return;
  }

  if (state.marketFeed.stale) {
    const warning = el("div", "market-feed-warning");
    warning.append(icon("clock", 15), el("span", "", "部分来源暂时不可用，已保留其余在线结果或最近缓存。"));
    section.appendChild(warning);
  }
  renderMarketSources(section, state.marketFeed);
  const config = MARKET_SECTIONS[state.marketSection];
  const caption = el("div", "market-feed-caption");
  caption.append(el("strong", "", config.title), el("span", "", config.description));
  section.appendChild(caption);
  const items = state.marketFeed[state.marketSection] || [];
  if (!items.length) {
    section.appendChild(emptyState("该榜单暂无数据", "可以刷新或切换到其他榜单。"));
  } else {
    items.forEach((skill, index) => section.appendChild(renderMarketRow(skill, config.metric, config.metricLabel, index + 1, config.sourceRank !== false)));
  }
  page.appendChild(section);
}

function renderSkillMarket(page) {
  const notice = el("div", "estimate-notice");
  notice.append(icon("sparkles"));
  const copy = el("div");
  copy.append(el("strong", "", "在线目录、推荐与独立榜单"), el("span", "", "数据来自 skills.sh、SkillsMP 与 EverythingSkill；不同来源不混排，程序不会自动执行第三方代码。"));
  notice.appendChild(copy);
  page.appendChild(notice);
  const form = el("form", "skills-toolbar card market-toolbar");
  const search = renderSearch(state.marketQuery, "搜索用途，例如 ppt、frontend、testing", (value) => { state.marketQuery = value; });
  const submit = el("button", "primary-button", state.marketStatus === "loading" ? "搜索中" : "搜索市场");
  submit.type = "submit";
  submit.disabled = state.marketStatus === "loading";
  form.append(search, submit);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void searchMarketSkills();
  });
  page.appendChild(form);
  renderMarketSearchResults(page);
  renderMarketDiscovery(page);
}

function renderSkills(data) {
  const page = el("div", "main-content section-page");
  page.append(renderPageHeader(), renderSkillTabs());
  if (state.skillTab === "market") {
    renderSkillMarket(page);
    return page;
  }
  if (!state.components && state.componentStatus === "error") {
    page.appendChild(emptyState("组件清单读取失败", state.componentError, true));
    return page;
  }
  if (!state.components) {
    page.appendChild(emptyState("正在扫描 Codex 组件", "正在读取本地插件、MCP 和 Skill 清单。", true));
    return page;
  }
  if (state.skillTab === "plugins") renderPlugins(page);
  else if (state.skillTab === "mcp") renderMcpServers(page);
  else renderLocalSkills(page, data);
  return page;
}

function emptyState(title, description, standalone = false) {
  const node = el("div", standalone ? "empty-state card" : "empty-state");
  node.append(icon("folder", 24), el("strong", "", title), el("p", "", description));
  return node;
}

function renderLoading() {
  app.className = "application loading-application";
  const loading = el("div", "loading-screen");
  const mark = el("span", "brand-mark");
  mark.appendChild(icon("bolt", 18));
  loading.append(mark, el("strong", "", `${PRODUCT_NAME} 正在读取本地记录`), el("span", "loading-line"));
  app.replaceChildren(loading);
}

function renderError(message) {
  app.className = "application loading-application";
  const error = el("div", "error-screen");
  error.append(el("strong", "", "无法读取本地用量"), el("p", "", message));
  const retry = el("button", "primary-button", "重试");
  retry.type = "button";
  retry.addEventListener("click", load);
  error.appendChild(retry);
  app.replaceChildren(error);
}

function render() {
  if (!state.data) {
    renderLoading();
    return;
  }
  if (isWidget) {
    renderWidget(state.data);
    return;
  }
  app.className = "application";
  const main = state.view === "overview" ? renderOverview(state.data)
    : state.view === "projects" ? renderProjects(state.data) : renderSkills(state.data);
  if (state.data.error) {
    const warning = el("div", "scan-warning", `上次扫描未完整完成：${state.data.error}`);
    main.prepend(warning);
  }
  app.replaceChildren(renderTopBar(), main);
}

async function refreshData() {
  try {
    await fetch("/api/refresh", { method: "POST" });
    showToast("已开始增量扫描");
    await Promise.all([load(), loadLimits(true)]);
  } catch (error) {
    showToast(`刷新失败：${error.message}`);
  }
}

function scheduleLimitRefresh() {
  clearTimeout(state.limitTimer);
  if (!state.refreshSeconds) return;
  state.limitTimer = setTimeout(() => void loadLimits(true), state.refreshSeconds * 1000);
}

async function loadLimits(force = false) {
  try {
    const params = new URLSearchParams(rangeParams().replace(/^\?/, ""));
    if (force) params.set("refresh", "1");
    const endpoint = isWidget ? `/api/limits${force ? "?refresh=1" : ""}` : `/api/costs?${params}`;
    const response = await fetch(endpoint, { cache: "no-store" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    if (isWidget) {
      state.limits = value;
    } else {
      state.limits = value.limits;
      state.costs = value.costs;
      state.quotaHistory = value.quotaHistory;
      state.exchangeRate = value.exchangeRate;
      state.costError = "";
    }
    state.limitError = value.limitError || "";
    if (state.data && state.view === "overview") render();
  } catch (error) {
    state.limitError = `额度读取失败：${error.message}`;
    if (!isWidget) state.costError = `费用估算失败：${error.message}`;
    if (state.data && state.view === "overview") render();
  } finally {
    scheduleLimitRefresh();
  }
}

async function loadComponents(force = false) {
  if (state.componentStatus === "loading" || state.componentStatus === "refreshing") return;
  state.componentStatus = state.components ? "refreshing" : "loading";
  state.componentError = "";
  if (state.data && state.view === "skills") render();
  try {
    const response = await fetch(`/api/components${force ? "?refresh=1" : ""}`, { cache: "no-store" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    state.components = value;
    state.componentStatus = "ready";
  } catch (error) {
    state.componentStatus = "error";
    state.componentError = error.message;
  }
  if (state.data && state.view === "skills") render();
}

async function load() {
  try {
    const wasScanning = state.data?.status === "scanning";
    const response = await fetch(`/api/usage${rangeParams()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.data = await response.json();
    render();
    clearTimeout(state.timer);
    if (state.data.status === "scanning") state.timer = setTimeout(load, 750);
    else if (wasScanning) void loadLimits();
  } catch (error) {
    renderError(`读取失败：${error.message}`);
  }
}

const savedTheme = localStorage.getItem("codex-usage-theme");
if (savedTheme === "light" || savedTheme === "dark") document.documentElement.dataset.theme = savedTheme;
load();
void loadLimits();
if (state.view === "skills") void loadComponents();
if (state.skillTab === "market" && state.marketQuery.trim().length >= 2) void searchMarketSkills();
if (state.skillTab === "market") void loadMarketFeed();
state.countdownTimer = setInterval(updateCountdowns, 10_000);
state.marketFeedTimer = setInterval(() => {
  if (state.view === "skills" && state.skillTab === "market" && document.visibilityState === "visible") void loadMarketFeed(true);
}, 5 * 60_000);
