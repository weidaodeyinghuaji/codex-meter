namespace CodexUsageWin;

internal sealed class TrayAppContext : ApplicationContext
{
    private readonly ServerManager _server = new();
    private readonly UsagePoller _poller;
    private readonly CodexActivityMonitor _activityMonitor = new();
    private readonly NotifyIcon _tray;
    private readonly ToolStripMenuItem _summary;
    private readonly ToolStripMenuItem _widgetItem;
    private readonly ToolStripMenuItem _startupItem;
    private DashboardForm? _dashboard;
    private WidgetForm? _widget;
    private bool _quitting;

    public TrayAppContext()
    {
        _poller = new UsagePoller(() => _server.BaseUrl);
        _poller.Updated += OnUsageUpdated;
        _activityMonitor.Updated += OnActivityUpdated;

        var menu = new ContextMenuStrip
        {
            BackColor = Color.White,
            ForeColor = Color.FromArgb(17, 17, 17),
            Font = new Font("Segoe UI Variable Text", 9F, FontStyle.Regular, GraphicsUnit.Point),
            Renderer = new ToolStripProfessionalRenderer(new MeterColorTable()),
            ShowImageMargin = false,
            Padding = new Padding(4),
        };
        _summary = new ToolStripMenuItem("正在启动本地统计…") { Enabled = false };
        var open = new ToolStripMenuItem("打开完整面板", null, async (_, _) => await OpenDashboardAsync());
        _widgetItem = new ToolStripMenuItem("显示桌面卡片", null, (_, _) => ToggleWidget()) { Checked = true };
        var refresh = new ToolStripMenuItem("刷新 Codex 记录", null, async (_, _) =>
        {
            await _server.RefreshAsync();
            await _poller.PollAsync();
        });
        _startupItem = new ToolStripMenuItem("开机自动启动", null, (_, _) => ToggleStartup())
        {
            Checked = LaunchAtStartup.IsEnabled,
        };
        var quit = new ToolStripMenuItem("退出", null, (_, _) => Quit());
        menu.Items.AddRange([_summary, new ToolStripSeparator(), open, _widgetItem, refresh,
            new ToolStripSeparator(), _startupItem, new ToolStripSeparator(), quit]);

        _tray = new NotifyIcon
        {
            Icon = AppIcon.Load(),
            Text = AppIdentity.ProductName,
            Visible = true,
            ContextMenuStrip = menu,
        };
        _tray.MouseClick += async (_, eventArgs) =>
        {
            if (eventArgs.Button == MouseButtons.Left) await OpenDashboardAsync();
        };
        _ = InitializeAsync();
    }

    private async Task InitializeAsync()
    {
        if (!await _server.StartAsync())
        {
            _summary.Text = "启动失败";
            MessageBox.Show(_server.LastError ?? "未知错误", $"{AppIdentity.ProductName} 启动失败",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        EnsureWidget();
        _widget!.Show();
        _activityMonitor.Start();
        _poller.Start();
    }

    private async Task OpenDashboardAsync()
    {
        if (!await _server.StartAsync()) return;
        _dashboard ??= new DashboardForm(_server);
        await _dashboard.ShowDashboardAsync();
    }

    private void EnsureWidget()
    {
        if (_widget is not null) return;
        _widget = new WidgetForm();
        _widget.OpenDashboardRequested += async () => await OpenDashboardAsync();
    }

    private void ToggleWidget()
    {
        EnsureWidget();
        if (_widget!.Visible) _widget.Hide(); else _widget.Show();
        _widgetItem.Checked = _widget.Visible;
    }

    private void OnUsageUpdated(UsageSnapshot snapshot)
    {
        if (_quitting) return;
        if (_tray.ContextMenuStrip?.InvokeRequired == true)
        {
            _tray.ContextMenuStrip.BeginInvoke(new Action(() => OnUsageUpdated(snapshot)));
            return;
        }
        _summary.Text = snapshot.Status == "scanning"
            ? $"扫描中 · {FormatTokens(snapshot.Totals.Total)}"
            : $"近 30 天 · {FormatTokens(snapshot.Totals.Total)} · {snapshot.ProjectCount} 个项目";
        _widget?.UpdateUsage(snapshot);
    }

    private void OnActivityUpdated(CodexActivitySnapshot activity)
    {
        if (_quitting) return;
        if (_tray.ContextMenuStrip?.InvokeRequired == true)
        {
            _tray.ContextMenuStrip.BeginInvoke(new Action(() => OnActivityUpdated(activity)));
            return;
        }
        _widget?.UpdateActivity(activity);
    }

    private void ToggleStartup()
    {
        LaunchAtStartup.SetEnabled(!LaunchAtStartup.IsEnabled);
        _startupItem.Checked = LaunchAtStartup.IsEnabled;
    }

    private static string FormatTokens(long value)
    {
        if (value >= 1_000_000_000) return $"{value / 1_000_000_000d:0.##}B";
        if (value >= 1_000_000) return $"{value / 1_000_000d:0.##}M";
        if (value >= 1_000) return $"{value / 1_000d:0.##}K";
        return value.ToString("N0");
    }

    private void Quit()
    {
        if (_quitting) return;
        _quitting = true;
        _tray.Visible = false;
        _poller.Dispose();
        _activityMonitor.Dispose();
        _dashboard?.CloseForExit();
        _widget?.CloseForExit();
        _server.Dispose();
        _tray.Dispose();
        ExitThread();
    }
}

internal sealed class MeterColorTable : ProfessionalColorTable
{
    private static readonly Color Surface = Color.White;
    private static readonly Color Soft = Color.FromArgb(247, 247, 246);
    private static readonly Color Line = Color.FromArgb(229, 229, 227);

    public override Color ToolStripDropDownBackground => Surface;
    public override Color MenuBorder => Line;
    public override Color MenuItemBorder => Line;
    public override Color MenuItemSelected => Soft;
    public override Color MenuItemSelectedGradientBegin => Soft;
    public override Color MenuItemSelectedGradientEnd => Soft;
    public override Color MenuItemPressedGradientBegin => Soft;
    public override Color MenuItemPressedGradientMiddle => Soft;
    public override Color MenuItemPressedGradientEnd => Soft;
    public override Color ImageMarginGradientBegin => Surface;
    public override Color ImageMarginGradientMiddle => Surface;
    public override Color ImageMarginGradientEnd => Surface;
    public override Color SeparatorDark => Line;
    public override Color SeparatorLight => Surface;
}

internal static class AppIcon
{
    public static Icon Load()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "assets", "app.ico");
        if (File.Exists(path)) return new Icon(path);
        return Icon.ExtractAssociatedIcon(Application.ExecutablePath)
            ?? new Icon(SystemIcons.Application, SystemIcons.Application.Size);
    }
}
