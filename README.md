# Codex Meter

<p align="center">
  <strong>专为 Codex 打造的 Windows 本地用量、额度与项目分析工具</strong>
</p>

<p align="center">
  无需登录 · 数据不出本机 · 桌面卡片 · 项目/会话分析 · Skill 市场
</p>

<p align="center">
  <a href="https://github.com/weidaodeyinghuaji/codex-meter/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/weidaodeyinghuaji/codex-meter?display_name=tag&sort=semver"></a>
  <a href="https://github.com/weidaodeyinghuaji/codex-meter/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/weidaodeyinghuaji/codex-meter/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-0f766e"></a>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-2563eb">
  <img alt="Privacy" src="https://img.shields.io/badge/data-local--only-16a34a">
</p>

![Codex Meter 完整面板](docs/images/dashboard.png)

## 为什么做这个项目

Codex 本地会话中已经保存了 Token、项目目录和任务信息，但这些数据不容易直观看到。Codex Meter 把它们整理成一个轻量 Windows 应用：桌面上随时查看额度，完整面板中分析项目、会话、趋势和 Skill 使用情况。

本项目由 [@weidaodeyinghuaji](https://github.com/weidaodeyinghuaji) 设计并完成 Codex 专用 Windows 二次开发、功能裁剪、界面重构和本地数据分析实现。项目基于 [mm7894215/TokenTracker](https://github.com/mm7894215/TokenTracker) 的 MIT 授权版本开发，并依法保留上游署名与第三方声明。

## 主要功能

- **额度一眼看清**：显示 Codex 5 小时与 7 天剩余额度、重置时间和自动刷新状态。
- **桌面实时卡片**：展示近 30 天总量、活动状态、额度和项目排行，不挤占完整面板。
- **完整 Token 分析**：今天、7 天、30 天、90 天、累计和自定义时间范围。
- **项目与会话统计**：按真实工作目录聚合，支持搜索、排序、展开和 CSV/JSON 导出。
- **继续或整理任务**：恢复 Codex 会话、复制路径、打开资源管理器和软删除会话。
- **趋势与热力图**：查看每日趋势及最长 365 天活动热力图。
- **Skill 管理**：查看本机 Skill、Plugin、MCP，并搜索在线市场、趋势榜和 GitHub 推荐。
- **活动状态动画**：根据本地 Codex 会话事件显示空闲、思考、工具执行和回复状态。
- **本地优先**：不需要账号，不上传会话，不提供排行榜、成就或云同步。

## 界面预览

### 桌面卡片

<p align="center">
  <img src="docs/images/desktop-widget.png" alt="Codex Meter 桌面卡片" width="430">
</p>

### 项目与会话

![项目与会话分析](docs/images/projects.png)

### Skill 与组件

![Skill 与组件面板](docs/images/skills.png)

## 下载与使用

### 普通用户

1. 打开 [Releases](https://github.com/weidaodeyinghuaji/codex-meter/releases/latest)。
2. 下载 `CodexMeter-1.7.1-win-x64-portable.zip`。
3. 解压到普通文件夹，不要直接在 ZIP 内运行。
4. 双击 `CodexMeter.exe`。
5. 双击桌面卡片或使用托盘菜单打开完整面板。

运行要求：Windows 10/11 x64，本机已使用过 Codex CLI 或 Codex App。完整面板依赖 Microsoft Edge WebView2 Runtime，绝大多数 Windows 10/11 已预装。

### 从源码运行

要求 Node.js 20 或更高版本：

```powershell
git clone https://github.com/weidaodeyinghuaji/codex-meter.git
cd codex-meter
npm install
npm start
```

浏览器打开 `http://127.0.0.1:7685`。

## 测试与 Windows 构建

```powershell
npm test
npm run build:windows
```

便携包输出到 `dist/`。Windows 客户端使用 .NET 8 WinForms 与 WebView2，构建机需要 .NET 8 SDK。

## 数据从哪里来

Codex Meter 只读取本机 Codex 产生的数据：

- `~/.codex/sessions/**/*.jsonl`
- `~/.codex/session_index.jsonl`
- `~/.codex/config.toml` 及本机可识别的 Skill、Plugin、MCP 配置

项目按会话中的真实工作目录 `cwd` 聚合。5 小时和 7 天额度优先通过本机 Codex CLI RPC 获取，并使用有时效限制的本地缓存处理偶发缺失，不会把两个额度窗口相互替代。

## 隐私与联网说明

- Token 统计、项目分析和会话处理都在本机完成。
- 不上传会话数据，不保存对话正文，不要求登录。
- 在线 Skill 市场会访问 `skills.sh` 和 SkillsMP 的公开页面/API。
- 手动搜索时只发送搜索关键词，不发送本机 Codex 会话或用量。
- 会话“删除”是软删除，文件移动到 `%USERPROFILE%\.codex-meter\trash`。

更完整的操作方法见 [用户手册](USER-GUIDE.zh-CN.md)，维护和架构说明见 [项目交接文档](额度查询软件_项目交接文档.md)。

## 项目结构

```text
CodexUsageWin/                 Windows 托盘、桌面卡片与 WebView2 外壳
src/codex-usage/              本地服务、统计、额度和 Skill 市场
src/codex-usage/public/       完整面板前端
src/lib/codex-rollout-parser.js
test/                         Node 自动化测试
scripts/build-windows.ps1     Windows 便携包构建
docs/images/                  README 展示图片
```

## 参与项目

Bug、体验问题和功能建议欢迎提交 [Issue](https://github.com/weidaodeyinghuaji/codex-meter/issues)。提交代码前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要公开包含个人会话内容的日志。

## 作者与许可证

- Codex 专用版本设计与开发：[@weidaodeyinghuaji](https://github.com/weidaodeyinghuaji)
- 上游项目：[TokenTracker](https://github.com/mm7894215/TokenTracker)，作者 `mm7894215`
- 许可证：MIT，详见 [LICENSE](LICENSE)
- 第三方声明：[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)

如果这个项目对你有帮助，可以点一个 Star。它能让更多需要本地 Codex 用量工具的人更容易找到项目。
