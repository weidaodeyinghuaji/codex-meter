using System.Text.Json;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Runtime.InteropServices;

namespace CodexUsageWin;

internal sealed class WidgetForm : Form
{
    private readonly Label _total = MakeLabel("0", 23, FontStyle.Bold);
    private readonly Label _period = MakeLabel("近 30 天", 10, FontStyle.Regular);
    private readonly ActivityStatusIndicator _activity = new();
    private readonly QuotaStrip _quota = new();
    private readonly CostStrip _cost = new();
    private readonly ContextMenuStrip _menu = new();
    private readonly ToolStripMenuItem _usdMenu = new("美元（USD）");
    private readonly ToolStripMenuItem _cnyMenu = new("人民币（CNY）");
    private Point _dragOrigin;
    private bool _dragging;
    private bool _allowClose;

    public event Action? OpenDashboardRequested;

    public WidgetForm()
    {
        Text = $"{AppIdentity.ProductName} · 桌面卡片";
        Width = 430;
        Height = 408;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = Color.FromArgb(255, 255, 255);
        ForeColor = Color.FromArgb(17, 17, 17);
        Icon = AppIcon.Load();
        Padding = new Padding(18);
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);

        var logo = new PictureBox
        {
            Image = AppIcon.Load().ToBitmap(),
            SizeMode = PictureBoxSizeMode.Zoom,
            BackColor = Color.Transparent,
        };
        logo.SetBounds(18, 16, 30, 30);
        var title = MakeLabel(AppIdentity.ProductName, 10, FontStyle.Bold);
        title.SetBounds(57, 20, 185, 22);
        _period.ForeColor = Color.FromArgb(107, 107, 107);
        _period.TextAlign = ContentAlignment.MiddleRight;
        _period.SetBounds(280, 18, 130, 28);
        var kicker = MakeLabel("TOTAL TOKENS", 8, FontStyle.Regular);
        kicker.ForeColor = Color.FromArgb(160, 160, 160);
        kicker.SetBounds(20, 66, 180, 18);
        _total.AutoEllipsis = false;
        _total.SetBounds(18, 84, 392, 58);
        _activity.SetBounds(20, 165, 390, 52);
        _quota.SetBounds(20, 243, 390, 63);
        _cost.SetBounds(20, 323, 390, 68);
        Controls.AddRange([logo, title, _period, kicker, _total, _activity, _quota, _cost]);

        _menu.BackColor = Color.White;
        _menu.ForeColor = Color.FromArgb(17, 17, 17);
        _menu.Font = new Font("Segoe UI Variable Text", 9F, FontStyle.Regular, GraphicsUnit.Point);
        _menu.Renderer = new ToolStripProfessionalRenderer(new MeterColorTable());
        _menu.ShowImageMargin = false;
        _menu.Padding = new Padding(4);

        _menu.Items.Add("打开完整面板", null, (_, _) => OpenDashboardRequested?.Invoke());
        _menu.Items.Add("隐藏桌面卡片", null, (_, _) => Hide());
        var currencyMenu = new ToolStripMenuItem("成本显示货币");
        _usdMenu.Click += (_, _) => SetCurrency("USD");
        _cnyMenu.Click += (_, _) => SetCurrency("CNY");
        currencyMenu.DropDownItems.AddRange([_usdMenu, _cnyMenu]);
        _menu.Items.Add(currencyMenu);
        _menu.Items.Add(new ToolStripSeparator());
        var hint = _menu.Items.Add("提示：双击卡片可打开面板");
        hint.Enabled = false;
        ContextMenuStrip = _menu;
        _cost.CurrencyChanged += currency => SetCurrency(currency);
        SetCurrency(LoadCurrency(), false);

        foreach (Control control in Controls)
        {
            control.MouseDown += BeginDrag;
            control.MouseMove += Drag;
            control.MouseUp += EndDrag;
            control.DoubleClick += (_, _) => OpenDashboardRequested?.Invoke();
        }
        MouseDown += BeginDrag;
        MouseMove += Drag;
        MouseUp += EndDrag;
        DoubleClick += (_, _) => OpenDashboardRequested?.Invoke();
        SizeChanged += (_, _) => ApplyRoundedRegion();
        FormClosing += (_, eventArgs) =>
        {
            if (_allowClose) return;
            eventArgs.Cancel = true;
            Hide();
        };
        FormClosed += (_, _) => logo.Image?.Dispose();
        LoadLocation();
        ApplyRoundedRegion();
    }

    public void UpdateUsage(UsageSnapshot snapshot)
    {
        _total.Text = FormatTokens(snapshot.Totals.Total);
        _quota.UpdateLimits(snapshot.Limits);
        _cost.UpdateCost(snapshot.Costs, snapshot.Limits?.SevenDay, snapshot.ExchangeRate);
    }

    public void UpdateActivity(CodexActivitySnapshot activity) => _activity.UpdateActivity(activity);

    public void CloseForExit()
    {
        _allowClose = true;
        SaveLocation();
        Close();
    }

    private static Label MakeLabel(string text, float size, FontStyle style) => new()
    {
        Text = text,
        AutoEllipsis = true,
        ForeColor = Color.FromArgb(17, 17, 17),
        BackColor = Color.Transparent,
        Font = new Font("Segoe UI Variable Text", size, style, GraphicsUnit.Point),
    };

    internal static string FormatTokens(long value)
    {
        if (value >= 1_000_000_000) return $"{value / 1_000_000_000d:0.##}B";
        if (value >= 1_000_000) return $"{value / 1_000_000d:0.##}M";
        if (value >= 1_000) return $"{value / 1_000d:0.##}K";
        return value.ToString("N0");
    }

    private void BeginDrag(object? sender, MouseEventArgs eventArgs)
    {
        if (eventArgs.Button != MouseButtons.Left) return;
        _dragging = true;
        _dragOrigin = Cursor.Position;
    }

    private void Drag(object? sender, MouseEventArgs eventArgs)
    {
        if (!_dragging) return;
        var current = Cursor.Position;
        Location = new Point(Location.X + current.X - _dragOrigin.X, Location.Y + current.Y - _dragOrigin.Y);
        _dragOrigin = current;
    }

    private void EndDrag(object? sender, MouseEventArgs eventArgs)
    {
        if (!_dragging) return;
        _dragging = false;
        SaveLocation();
    }

    private static string SettingsPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        AppIdentity.DataFolder, "widget.json");

    private static string CurrencyPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        AppIdentity.DataFolder, "currency.txt");

    private static string LoadCurrency()
    {
        try
        {
            return File.ReadAllText(CurrencyPath).Trim().Equals("CNY", StringComparison.OrdinalIgnoreCase)
                ? "CNY" : "USD";
        }
        catch { return "USD"; }
    }

    private void SetCurrency(string currency, bool save = true)
    {
        var normalized = currency.Equals("CNY", StringComparison.OrdinalIgnoreCase) ? "CNY" : "USD";
        _cost.Currency = normalized;
        _usdMenu.Checked = normalized == "USD";
        _cnyMenu.Checked = normalized == "CNY";
        if (!save) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(CurrencyPath)!);
            File.WriteAllText(CurrencyPath, normalized);
        }
        catch { }
    }

    private void LoadLocation()
    {
        try
        {
            var point = JsonSerializer.Deserialize<Point>(File.ReadAllText(SettingsPath));
            var screen = Screen.AllScreens.FirstOrDefault(item => item.WorkingArea.IntersectsWith(new Rectangle(point, Size)));
            if (screen is null)
            {
                Location = DefaultLocation();
                return;
            }
            var area = screen.WorkingArea;
            Location = new Point(
                Math.Clamp(point.X, area.Left, Math.Max(area.Left, area.Right - Width)),
                Math.Clamp(point.Y, area.Top, Math.Max(area.Top, area.Bottom - Height)));
        }
        catch { Location = DefaultLocation(); }
    }

    private Point DefaultLocation()
    {
        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
        return new Point(area.Right - Width - 24, area.Bottom - Height - 24);
    }

    private void SaveLocation()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(SettingsPath)!);
            File.WriteAllText(SettingsPath, JsonSerializer.Serialize(Location));
        }
        catch { }
    }

    protected override void OnPaint(PaintEventArgs eventArgs)
    {
        base.OnPaint(eventArgs);
        eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using var pen = new Pen(Color.FromArgb(229, 229, 227));
        using var path = RoundedRectangle(new RectangleF(.5f, .5f, ClientSize.Width - 1, ClientSize.Height - 1), 16);
        eventArgs.Graphics.DrawPath(pen, path);
        using var divider = new Pen(Color.FromArgb(229, 229, 227));
        eventArgs.Graphics.DrawLine(divider, 20, 152, ClientSize.Width - 20, 152);
        eventArgs.Graphics.DrawLine(divider, 20, 228, ClientSize.Width - 20, 228);
        eventArgs.Graphics.DrawLine(divider, 20, 311, ClientSize.Width - 20, 311);
    }

    private void ApplyRoundedRegion()
    {
        var handle = CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 18, 18);
        Region = Region.FromHrgn(handle);
        DeleteObject(handle);
    }

    private static GraphicsPath RoundedRectangle(RectangleF bounds, float radius)
    {
        var diameter = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int width, int height);

    [DllImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DeleteObject(IntPtr handle);
}

internal sealed class ProjectUsageList : Control
{
    private readonly Font _nameFont = new("Segoe UI Variable Text", 9F, FontStyle.Bold, GraphicsUnit.Point);
    private readonly Font _valueFont = new("Segoe UI Variable Text", 9F, FontStyle.Bold, GraphicsUnit.Point);
    private readonly Font _emptyFont = new("Segoe UI Variable Text", 8.5F, FontStyle.Regular, GraphicsUnit.Point);
    private List<ProjectUsage> _projects = [];
    private int _contentHeight;
    private int _scrollOffset;
    private bool _draggingThumb;
    private int _dragStartY;
    private int _dragStartOffset;

    public ProjectUsageList()
    {
        BackColor = Color.White;
        TabStop = true;
        AccessibleRole = AccessibleRole.List;
        AccessibleName = "项目用量列表";
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer |
            ControlStyles.UserPaint | ControlStyles.Selectable, true);
    }

    public void UpdateProjects(IEnumerable<ProjectUsage> projects)
    {
        _projects = projects.ToList();
        RecalculateContentHeight();
        _scrollOffset = Math.Clamp(_scrollOffset, 0, MaxScrollOffset);
        Invalidate();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _nameFont.Dispose();
            _valueFont.Dispose();
            _emptyFont.Dispose();
        }
        base.Dispose(disposing);
    }

    protected override void OnPaint(PaintEventArgs eventArgs)
    {
        base.OnPaint(eventArgs);
        eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        eventArgs.Graphics.Clear(Color.White);
        RecalculateContentHeight();
        _scrollOffset = Math.Clamp(_scrollOffset, 0, MaxScrollOffset);

        if (_projects.Count == 0)
        {
            TextRenderer.DrawText(eventArgs.Graphics, "暂无项目", _emptyFont, ClientRectangle,
                Color.FromArgb(160, 160, 160), TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.NoPadding);
            return;
        }

        var contentWidth = Math.Max(1, ClientSize.Width - 12);
        var state = eventArgs.Graphics.Save();
        eventArgs.Graphics.SetClip(new Rectangle(0, 0, contentWidth, ClientSize.Height));
        var y = -_scrollOffset;
        for (var index = 0; index < _projects.Count; index++)
        {
            var project = _projects[index];
            var rowHeight = MeasureRowHeight(project, contentWidth);
            if (y < ClientSize.Height && y + rowHeight > 0)
                DrawProject(eventArgs.Graphics, project, index, y, rowHeight, contentWidth);
            y += rowHeight;
        }
        eventArgs.Graphics.Restore(state);
        DrawScrollbar(eventArgs.Graphics);
    }

    protected override void OnResize(EventArgs eventArgs)
    {
        base.OnResize(eventArgs);
        RecalculateContentHeight();
        _scrollOffset = Math.Clamp(_scrollOffset, 0, MaxScrollOffset);
        Invalidate();
    }

    protected override void OnMouseEnter(EventArgs eventArgs)
    {
        base.OnMouseEnter(eventArgs);
        Focus();
    }

    protected override void OnMouseWheel(MouseEventArgs eventArgs)
    {
        base.OnMouseWheel(eventArgs);
        var lines = Math.Max(1, SystemInformation.MouseWheelScrollLines);
        ScrollTo(_scrollOffset - Math.Sign(eventArgs.Delta) * lines * 14);
    }

    protected override void OnMouseDown(MouseEventArgs eventArgs)
    {
        base.OnMouseDown(eventArgs);
        if (eventArgs.Button != MouseButtons.Left || eventArgs.X < ClientSize.Width - 14 || MaxScrollOffset == 0) return;
        Focus();
        var thumb = ThumbBounds();
        if (!thumb.Contains(eventArgs.Location))
        {
            var target = eventArgs.Y - thumb.Height / 2;
            ScrollTo((int)Math.Round(target / (double)Math.Max(1, ClientSize.Height - thumb.Height) * MaxScrollOffset));
            thumb = ThumbBounds();
        }
        _draggingThumb = true;
        _dragStartY = eventArgs.Y;
        _dragStartOffset = _scrollOffset;
        Capture = true;
    }

    protected override void OnMouseMove(MouseEventArgs eventArgs)
    {
        base.OnMouseMove(eventArgs);
        if (!_draggingThumb) return;
        var thumb = ThumbBounds();
        var trackRange = Math.Max(1, ClientSize.Height - thumb.Height);
        ScrollTo(_dragStartOffset + (int)Math.Round((eventArgs.Y - _dragStartY) / (double)trackRange * MaxScrollOffset));
    }

    protected override void OnMouseUp(MouseEventArgs eventArgs)
    {
        base.OnMouseUp(eventArgs);
        if (!_draggingThumb) return;
        _draggingThumb = false;
        Capture = false;
    }

    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Up or Keys.Down or Keys.PageUp or Keys.PageDown
        or Keys.Home or Keys.End || base.IsInputKey(keyData);

    protected override void OnKeyDown(KeyEventArgs eventArgs)
    {
        base.OnKeyDown(eventArgs);
        var target = eventArgs.KeyCode switch
        {
            Keys.Up => _scrollOffset - 28,
            Keys.Down => _scrollOffset + 28,
            Keys.PageUp => _scrollOffset - ClientSize.Height,
            Keys.PageDown => _scrollOffset + ClientSize.Height,
            Keys.Home => 0,
            Keys.End => MaxScrollOffset,
            _ => _scrollOffset,
        };
        if (target == _scrollOffset && eventArgs.KeyCode is not (Keys.Home or Keys.End)) return;
        ScrollTo(target);
        eventArgs.Handled = true;
    }

    private int MaxScrollOffset => Math.Max(0, _contentHeight - ClientSize.Height);

    private void ScrollTo(int offset)
    {
        var next = Math.Clamp(offset, 0, MaxScrollOffset);
        if (next == _scrollOffset) return;
        _scrollOffset = next;
        Invalidate();
    }

    private void RecalculateContentHeight()
    {
        var contentWidth = Math.Max(1, ClientSize.Width - 12);
        _contentHeight = _projects.Sum(project => MeasureRowHeight(project, contentWidth));
    }

    private int MeasureRowHeight(ProjectUsage project, int contentWidth)
    {
        var nameWidth = Math.Max(60, contentWidth - 130);
        return Math.Max(40, WrapProjectName(project.Name, nameWidth).Count * (_nameFont.Height + 1) + 18);
    }

    private void DrawProject(Graphics graphics, ProjectUsage project, int index, int y, int rowHeight, int contentWidth)
    {
        var rankBounds = new Rectangle(0, y + 9, 20, 20);
        using (var rankBrush = new SolidBrush(Color.FromArgb(247, 247, 246)))
            graphics.FillEllipse(rankBrush, rankBounds);
        TextRenderer.DrawText(graphics, (index + 1).ToString(), _emptyFont, rankBounds,
            Color.FromArgb(107, 107, 107), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);

        const int totalWidth = 92;
        var nameBounds = new Rectangle(30, y + 9, Math.Max(60, contentWidth - 30 - totalWidth), rowHeight - 18);
        var lineY = nameBounds.Top;
        foreach (var line in WrapProjectName(project.Name, nameBounds.Width))
        {
            TextRenderer.DrawText(graphics, line, _nameFont,
                new Rectangle(nameBounds.Left, lineY, nameBounds.Width, _nameFont.Height + 1), Color.FromArgb(17, 17, 17),
                TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);
            lineY += _nameFont.Height + 1;
        }
        var totalBounds = new Rectangle(contentWidth - totalWidth, y + 9, totalWidth, 20);
        TextRenderer.DrawText(graphics, WidgetForm.FormatTokens(project.Totals.Total), _valueFont, totalBounds,
            Color.FromArgb(17, 17, 17), TextFormatFlags.Right | TextFormatFlags.Top | TextFormatFlags.NoPadding);

        using var divider = new Pen(Color.FromArgb(239, 239, 237));
        graphics.DrawLine(divider, 0, y + rowHeight - 1, contentWidth, y + rowHeight - 1);
    }

    private List<string> WrapProjectName(string value, int maxWidth)
    {
        var lines = new List<string>();
        if (string.IsNullOrEmpty(value))
        {
            lines.Add("未命名项目");
            return lines;
        }

        var start = 0;
        while (start < value.Length)
        {
            var low = start + 1;
            var high = value.Length;
            var fit = start;
            while (low <= high)
            {
                var middle = low + (high - low) / 2;
                var candidate = value[start..middle];
                var measured = TextRenderer.MeasureText(candidate, _nameFont,
                    new Size(int.MaxValue, _nameFont.Height + 2), TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);
                if (measured.Width <= maxWidth)
                {
                    fit = middle;
                    low = middle + 1;
                }
                else
                {
                    high = middle - 1;
                }
            }

            if (fit == start) fit = Math.Min(start + 1, value.Length);
            var end = fit;
            if (fit < value.Length)
            {
                var minimumPreferredBreak = start + (fit - start) / 2;
                for (var index = fit - 1; index >= minimumPreferredBreak; index--)
                {
                    if (value[index] is not (' ' or '\\' or '/' or '-' or '_' or '.')) continue;
                    end = index + 1;
                    break;
                }
            }

            lines.Add(value[start..end]);
            start = end;
            while (start < value.Length && value[start] == ' ') start++;
        }
        return lines;
    }

    private Rectangle ThumbBounds()
    {
        if (MaxScrollOffset == 0) return Rectangle.Empty;
        var thumbHeight = Math.Max(20, (int)Math.Round(ClientSize.Height * (ClientSize.Height / (double)_contentHeight)));
        var top = (int)Math.Round((ClientSize.Height - thumbHeight) * (_scrollOffset / (double)MaxScrollOffset));
        return new Rectangle(ClientSize.Width - 5, top, 4, thumbHeight);
    }

    private void DrawScrollbar(Graphics graphics)
    {
        if (MaxScrollOffset == 0) return;
        using var track = new SolidBrush(Color.FromArgb(247, 247, 246));
        graphics.FillRectangle(track, ClientSize.Width - 5, 0, 4, ClientSize.Height);
        using var thumb = new SolidBrush(Color.FromArgb(197, 197, 193));
        graphics.FillRectangle(thumb, ThumbBounds());
    }
}

internal sealed class QuotaStrip : Control
{
    private readonly Font _titleFont = new("Segoe UI Variable Text", 9F, FontStyle.Bold, GraphicsUnit.Point);
    private readonly Font _valueFont = new("Segoe UI Variable Text", 10F, FontStyle.Bold, GraphicsUnit.Point);
    private readonly Font _detailFont = new("Segoe UI Variable Text", 8.5F, FontStyle.Regular, GraphicsUnit.Point);
    private RateLimitWindow? _fiveHour;
    private RateLimitWindow? _sevenDay;

    public QuotaStrip()
    {
        BackColor = Color.White;
        AccessibleName = "Codex 额度";
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);
    }

    public void UpdateLimits(CodexLimits? limits)
    {
        _fiveHour = limits?.FiveHour;
        _sevenDay = limits?.SevenDay;
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs eventArgs)
    {
        base.OnPaint(eventArgs);
        eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        eventArgs.Graphics.Clear(Color.White);

        var middle = ClientSize.Width / 2;
        DrawWindow(eventArgs.Graphics, new Rectangle(0, 0, middle - 12, ClientSize.Height), "5 小时额度", _fiveHour);
        DrawWindow(eventArgs.Graphics, new Rectangle(middle + 12, 0, ClientSize.Width - middle - 12, ClientSize.Height), "7 天额度", _sevenDay);

        using var divider = new Pen(Color.FromArgb(229, 229, 227));
        eventArgs.Graphics.DrawLine(divider, middle, 1, middle, ClientSize.Height - 2);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _titleFont.Dispose();
            _valueFont.Dispose();
            _detailFont.Dispose();
        }
        base.Dispose(disposing);
    }

    private void DrawWindow(Graphics graphics, Rectangle bounds, string title, RateLimitWindow? window)
    {
        var remaining = window?.RemainingPercent;
        var percent = remaining.HasValue ? Math.Clamp(remaining.Value, 0d, 100d) : 0d;
        var value = remaining.HasValue ? $"{percent:0.#}%" : "--";
        const int valueWidth = 72;
        var titleBounds = new Rectangle(bounds.Left, bounds.Top, Math.Max(1, bounds.Width - valueWidth - 6), 28);
        var valueBounds = new Rectangle(bounds.Right - valueWidth, bounds.Top, valueWidth, 28);
        TextRenderer.DrawText(graphics, title, _titleFont, titleBounds, Color.FromArgb(17, 17, 17),
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);
        TextRenderer.DrawText(graphics, value, _valueFont, valueBounds, Color.FromArgb(17, 17, 17),
            TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);

        var detail = window is null ? "暂未返回额度" : FormatReset(window.ResetAt);
        TextRenderer.DrawText(graphics, detail, _detailFont,
            new Rectangle(bounds.Left, bounds.Top + 28, bounds.Width, 20), Color.FromArgb(107, 107, 107),
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);

        var barBounds = new Rectangle(bounds.Left, bounds.Bottom - 7, bounds.Width, 6);
        using var track = RoundedBar(barBounds, 3);
        using var trackBrush = new SolidBrush(Color.FromArgb(239, 239, 237));
        graphics.FillPath(trackBrush, track);
        if (!remaining.HasValue || percent <= 0) return;

        var state = graphics.Save();
        graphics.SetClip(track);
        using var fill = new SolidBrush(Color.FromArgb(22, 163, 74));
        graphics.FillRectangle(fill, barBounds.Left, barBounds.Top,
            (float)(barBounds.Width * percent / 100d), barBounds.Height);
        graphics.Restore(state);
    }

    private static string FormatReset(DateTimeOffset? resetAt)
    {
        if (!resetAt.HasValue) return "重置时间未知";
        var remaining = resetAt.Value.ToLocalTime() - DateTimeOffset.Now;
        if (remaining <= TimeSpan.Zero) return "等待额度刷新";
        if (remaining.TotalDays >= 1)
            return remaining.Hours > 0
                ? $"{(int)remaining.TotalDays} 天 {remaining.Hours} 小时后重置"
                : $"{(int)remaining.TotalDays} 天后重置";
        if (remaining.TotalHours >= 1)
            return remaining.Minutes > 0
                ? $"{(int)remaining.TotalHours} 小时 {remaining.Minutes} 分后重置"
                : $"{(int)remaining.TotalHours} 小时后重置";
        return $"{Math.Max(1, (int)Math.Ceiling(remaining.TotalMinutes))} 分钟后重置";
    }

    private static GraphicsPath RoundedBar(Rectangle bounds, float radius)
    {
        var diameter = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }
}

internal sealed class CostStrip : Control
{
    private readonly Font _titleFont = new("Segoe UI Variable Text", 8.5F, FontStyle.Regular, GraphicsUnit.Point);
    private readonly Font _amountFont = new("Segoe UI Variable Display", 17F, FontStyle.Bold, GraphicsUnit.Point);
    private readonly Font _metaFont = new("Segoe UI Variable Text", 8.5F, FontStyle.Regular, GraphicsUnit.Point);
    private readonly Font _toggleFont = new("Segoe UI Variable Text", 8F, FontStyle.Bold, GraphicsUnit.Point);
    private CostSummary? _costs;
    private RateLimitWindow? _sevenDay;
    private ExchangeRateInfo? _exchangeRate;
    private string _currency = "USD";

    public event Action<string>? CurrencyChanged;

    public string Currency
    {
        get => _currency;
        set
        {
            _currency = value.Equals("CNY", StringComparison.OrdinalIgnoreCase) ? "CNY" : "USD";
            Invalidate();
        }
    }

    public CostStrip()
    {
        BackColor = Color.White;
        Cursor = Cursors.Hand;
        AccessibleName = "本周期 API 等价成本，可切换美元或人民币";
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);
    }

    public void UpdateCost(CostSummary? costs, RateLimitWindow? sevenDay, ExchangeRateInfo? exchangeRate)
    {
        _costs = costs;
        _sevenDay = sevenDay;
        _exchangeRate = exchangeRate;
        Invalidate();
    }

    protected override void OnMouseUp(MouseEventArgs eventArgs)
    {
        base.OnMouseUp(eventArgs);
        if (eventArgs.Button != MouseButtons.Left || !ToggleBounds().Contains(eventArgs.Location)) return;
        CurrencyChanged?.Invoke(eventArgs.X < ToggleBounds().Left + ToggleBounds().Width / 2 ? "USD" : "CNY");
    }

    protected override void OnPaint(PaintEventArgs eventArgs)
    {
        base.OnPaint(eventArgs);
        var graphics = eventArgs.Graphics;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        graphics.Clear(Color.White);

        TextRenderer.DrawText(graphics, "本周期已用 · API 等价", _titleFont,
            new Rectangle(0, 0, 210, 21), Color.FromArgb(107, 107, 107),
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);
        DrawToggle(graphics);

        var period = _costs?.QuotaCycle ?? _costs?.SevenDays;
        var amount = FormatAmount(period?.TotalUsd);
        TextRenderer.DrawText(graphics, amount, _amountFont,
            new Rectangle(0, 22, 184, 40), Color.FromArgb(17, 17, 17),
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);

        var used = _sevenDay?.UsedPercent
            ?? (_sevenDay?.RemainingPercent.HasValue == true ? 100d - _sevenDay.RemainingPercent.Value : null);
        var equivalent = _costs?.WeeklyEquivalent;
        var weeklyTotal = equivalent is null ? "周总额折算 --" : $"周总额折算 ≈ {FormatAmount(equivalent.TotalUsd)}";
        TextRenderer.DrawText(graphics, weeklyTotal, _metaFont,
            new Rectangle(188, 25, 202, 18), Color.FromArgb(53, 53, 53),
            TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);

        var detail = equivalent is not null
            ? $"范围 {FormatAmount(equivalent.LowerUsd)}–{FormatAmount(equivalent.UpperUsd)}"
            : used.HasValue
                ? $"已用 {Math.Clamp(used.Value, 0d, 100d):0.#}% · 剩余 {Math.Clamp(100d - used.Value, 0d, 100d):0.#}%"
            : "周额度暂不可用";
        TextRenderer.DrawText(graphics, detail, _metaFont,
            new Rectangle(188, 44, 202, 18), Color.FromArgb(125, 125, 125),
            TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine
            | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _titleFont.Dispose();
            _amountFont.Dispose();
            _metaFont.Dispose();
            _toggleFont.Dispose();
        }
        base.Dispose(disposing);
    }

    private Rectangle ToggleBounds() => new(ClientSize.Width - 102, 0, 102, 22);

    private void DrawToggle(Graphics graphics)
    {
        var bounds = ToggleBounds();
        using var outer = RoundedRectangle(bounds, 11);
        using var background = new SolidBrush(Color.FromArgb(245, 245, 243));
        graphics.FillPath(background, outer);

        var active = _currency == "CNY"
            ? new Rectangle(bounds.Left + bounds.Width / 2, bounds.Top, bounds.Width / 2, bounds.Height)
            : new Rectangle(bounds.Left, bounds.Top, bounds.Width / 2, bounds.Height);
        using var activePath = RoundedRectangle(active, 11);
        using var activeBrush = new SolidBrush(Color.FromArgb(17, 17, 17));
        graphics.FillPath(activeBrush, activePath);

        DrawToggleText(graphics, "USD", new Rectangle(bounds.Left, bounds.Top, bounds.Width / 2, bounds.Height), _currency == "USD");
        DrawToggleText(graphics, "CNY", new Rectangle(bounds.Left + bounds.Width / 2, bounds.Top, bounds.Width / 2, bounds.Height), _currency == "CNY");
    }

    private void DrawToggleText(Graphics graphics, string text, Rectangle bounds, bool active)
    {
        TextRenderer.DrawText(graphics, text, _toggleFont, bounds,
            active ? Color.White : Color.FromArgb(107, 107, 107),
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine
            | TextFormatFlags.NoPadding);
    }

    private string FormatAmount(double? usd)
    {
        if (!usd.HasValue) return "--";
        if (_currency == "CNY")
        {
            if (_exchangeRate?.Rate is not double rate) return "--";
            return (usd.Value * rate).ToString("C2", CultureInfo.GetCultureInfo("zh-CN"));
        }
        return usd.Value.ToString("C2", CultureInfo.GetCultureInfo("en-US"));
    }

    private static GraphicsPath RoundedRectangle(Rectangle bounds, float radius)
    {
        var diameter = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }
}
