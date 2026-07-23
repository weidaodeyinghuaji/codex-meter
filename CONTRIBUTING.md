# 参与贡献

感谢你愿意改进 Codex Meter。

## 提交问题

- 先搜索现有 Issue，避免重复。
- 写明 Windows 版本、Codex 使用方式、Codex Meter 版本和复现步骤。
- 可以附界面截图，但必须遮盖项目路径、会话标题和个人信息。
- 不要上传 `~/.codex/sessions` 原始会话文件。

## 本地开发

```powershell
npm install
npm test
npm start
```

Windows 客户端还需要 .NET 8 SDK：

```powershell
dotnet build CodexUsageWin/CodexUsageWin.csproj -c Release
```

## Pull Request 要求

1. 一个 PR 只解决一个明确问题。
2. 保持“仅 Codex、本地优先、无需登录”的产品边界。
3. UI 修改需附修改前后截图，并检查 100%、125%、150% 显示缩放。
4. 数据口径或额度逻辑修改必须增加对应测试。
5. 提交前运行 `npm test` 和相关 .NET 构建。
6. 不提交 `dist/`、`artifacts/`、日志、缓存或个人 Codex 数据。

## 代码风格

优先沿用现有结构和命名，避免为单一需求加入大型依赖或无关重构。对用户可见的文案使用简体中文，代码标识符保持项目现有英文风格。
