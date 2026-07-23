using System.Drawing.Drawing2D;

namespace CodexUsageWin;

internal sealed class ActivityStatusIndicator : Control
{
    private readonly Font _labelFont = new("Segoe UI Variable Text", 10F, FontStyle.Bold, GraphicsUnit.Point);
    private readonly Font _detailFont = new("Segoe UI Variable Text", 8.5F, FontStyle.Regular, GraphicsUnit.Point);
    private readonly System.Windows.Forms.Timer _animationTimer = new() { Interval = 160 };
    private CodexActivitySnapshot _activity = new(CodexActivityKind.Detecting, "检测中");
    private int _phase;

    public ActivityStatusIndicator()
    {
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer
            | ControlStyles.ResizeRedraw | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor, true);
        BackColor = Color.Transparent;
        AccessibleName = "Codex 当前状态";
        _animationTimer.Tick += (_, _) =>
        {
            _phase = (_phase + 1) % 180;
            Invalidate(new Rectangle(Math.Max(0, Width - 122), 0, Math.Min(122, Width), Height));
        };
    }

    public void UpdateActivity(CodexActivitySnapshot activity)
    {
        _activity = activity;
        AccessibleName = $"Codex 当前状态：{activity.Label}";
        AccessibleDescription = activity.Detail;
        _phase = 0;
        if (activity.IsAnimated && SystemInformation.UIEffectsEnabled) _animationTimer.Start();
        else _animationTimer.Stop();
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs eventArgs)
    {
        base.OnPaint(eventArgs);
        eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        var color = StateColor(_activity.Kind);
        var visualizationLeft = Math.Max(270, Width - 122);
        using var background = RoundedRectangle(new RectangleF(.5f, .5f, Width - 1, Height - 1), 12);
        using var backgroundBrush = new SolidBrush(StateBackground(_activity.Kind));
        eventArgs.Graphics.FillPath(backgroundBrush, background);
        using var borderPen = new Pen(StateBorder(_activity.Kind));
        eventArgs.Graphics.DrawPath(borderPen, background);

        if (eventArgs.ClipRectangle.Left < visualizationLeft)
        {
            var center = new PointF(25, Height / 2f);
            using var iconBrush = new SolidBrush(Color.FromArgb(22, color));
            eventArgs.Graphics.FillEllipse(iconBrush, center.X - 14, center.Y - 14, 28, 28);
            using var dotBrush = new SolidBrush(color);
            eventArgs.Graphics.FillEllipse(dotBrush, center.X - 3, center.Y - 3, 6, 6);

            var textWidth = Math.Max(1, visualizationLeft - 58);
            TextRenderer.DrawText(eventArgs.Graphics, _activity.Label, _labelFont,
                new Rectangle(50, 5, textWidth, 21), Color.FromArgb(17, 17, 17),
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);
            TextRenderer.DrawText(eventArgs.Graphics, _activity.Detail, _detailFont,
                new Rectangle(50, 26, textWidth, 18), Color.FromArgb(107, 107, 107),
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine |
                TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);

            using var dividerPen = new Pen(Color.FromArgb(222, 222, 219));
            eventArgs.Graphics.DrawLine(dividerPen, visualizationLeft, 10, visualizationLeft, Height - 10);
        }
        DrawActivityTrace(eventArgs.Graphics, new Rectangle(visualizationLeft + 16, 9,
            Math.Max(1, Width - visualizationLeft - 28), Height - 18), color);
    }

    private void DrawActivityTrace(Graphics graphics, Rectangle bounds, Color color)
    {
        const int barCount = 9;
        const float barWidth = 5;
        var gap = Math.Max(2f, (bounds.Width - barCount * barWidth) / (barCount - 1f));
        var totalWidth = barCount * barWidth + (barCount - 1) * gap;
        var startX = bounds.Left + (bounds.Width - totalWidth) / 2f;
        var centerY = bounds.Top + bounds.Height / 2f;

        for (var index = 0; index < barCount; index++)
        {
            var height = TraceHeight(_activity.Kind, index, _phase, bounds.Height);
            var bar = new RectangleF(startX + index * (barWidth + gap), centerY - height / 2f, barWidth, height);
            using var path = RoundedRectangle(bar, Math.Min(barWidth / 2f, height / 2f));
            using var brush = new SolidBrush(Color.FromArgb(TraceOpacity(_activity.Kind, index, _phase), color));
            graphics.FillPath(brush, path);
        }
    }

    private static float TraceHeight(CodexActivityKind kind, int index, int phase, int availableHeight)
    {
        var maximum = Math.Max(6, availableHeight - 4);
        var raw = kind switch
        {
            CodexActivityKind.Thinking => 5 + 15 * (.5 + .5 * Math.Sin(index * .9 + phase * .52)),
            CodexActivityKind.Reasoning => 5 + 17 * Math.Abs(Math.Sin((index - 4) * .58 + phase * .42)),
            CodexActivityKind.Tool => 5 + 17 * Math.Max(0, 1 - CircularDistance(index, phase % 9, 9) / 2.2),
            CodexActivityKind.Responding => 5 + 14 * (.5 + .5 * Math.Sin(index * 1.2 - phase * .48)),
            CodexActivityKind.Detecting => 5 + 13 * (.5 + .5 * Math.Sin(index * .72 - phase * .4)),
            CodexActivityKind.Error => index is 3 or 5 ? 12 : index == 4 ? 22 : 5,
            _ => index == 4 ? 6 : 4,
        };
        return (float)Math.Clamp(raw, 3, maximum);
    }

    private static int TraceOpacity(CodexActivityKind kind, int index, int phase)
    {
        if (kind == CodexActivityKind.Idle) return index == 4 ? 150 : 55;
        if (kind == CodexActivityKind.Error) return 165;
        if (kind == CodexActivityKind.Tool)
            return (int)Math.Clamp(70 + 165 * Math.Max(0, 1 - CircularDistance(index, phase % 9, 9) / 2.5), 70, 235);
        return 185;
    }

    private static double CircularDistance(int first, int second, int length)
    {
        var distance = Math.Abs(first - second);
        return Math.Min(distance, length - distance);
    }

    private static Color StateColor(CodexActivityKind kind) => kind switch
    {
        CodexActivityKind.Thinking => Color.FromArgb(217, 119, 6),
        CodexActivityKind.Reasoning => Color.FromArgb(124, 58, 237),
        CodexActivityKind.Tool => Color.FromArgb(37, 99, 235),
        CodexActivityKind.Responding => Color.FromArgb(5, 150, 105),
        CodexActivityKind.Detecting => Color.FromArgb(37, 99, 235),
        CodexActivityKind.Error => Color.FromArgb(220, 38, 38),
        _ => Color.FromArgb(160, 160, 160),
    };

    private static Color StateBackground(CodexActivityKind kind) => kind switch
    {
        CodexActivityKind.Thinking => Color.FromArgb(255, 250, 240),
        CodexActivityKind.Reasoning => Color.FromArgb(249, 246, 255),
        CodexActivityKind.Tool or CodexActivityKind.Detecting => Color.FromArgb(245, 248, 255),
        CodexActivityKind.Responding => Color.FromArgb(243, 251, 247),
        CodexActivityKind.Error => Color.FromArgb(255, 246, 246),
        _ => Color.FromArgb(248, 248, 247),
    };

    private static Color StateBorder(CodexActivityKind kind) => kind switch
    {
        CodexActivityKind.Thinking => Color.FromArgb(245, 225, 186),
        CodexActivityKind.Reasoning => Color.FromArgb(228, 218, 247),
        CodexActivityKind.Tool or CodexActivityKind.Detecting => Color.FromArgb(216, 226, 247),
        CodexActivityKind.Responding => Color.FromArgb(210, 234, 223),
        CodexActivityKind.Error => Color.FromArgb(244, 214, 214),
        _ => Color.FromArgb(235, 235, 232),
    };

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

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _animationTimer.Dispose();
            _labelFont.Dispose();
            _detailFont.Dispose();
        }
        base.Dispose(disposing);
    }
}
