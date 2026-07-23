using System.Text;
using System.Text.Json;

namespace CodexUsageWin;

internal enum CodexActivityKind
{
    Detecting,
    Idle,
    Thinking,
    Reasoning,
    Tool,
    Responding,
    Error,
}

internal sealed record CodexActivitySnapshot(
    CodexActivityKind Kind,
    string Label,
    DateTimeOffset? LastActivityAt = null,
    string Detail = "")
{
    public bool IsAnimated => Kind is CodexActivityKind.Detecting or CodexActivityKind.Thinking
        or CodexActivityKind.Reasoning or CodexActivityKind.Tool or CodexActivityKind.Responding;
}

internal sealed class CodexActivityMonitor : IDisposable
{
    private const int TailBytes = 256 * 1024;
    private static readonly TimeSpan ActiveWindow = TimeSpan.FromSeconds(120);
    private readonly string _sessionsRoot;
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 500 };
    private readonly object _gate = new();
    private FileSystemWatcher? _watcher;
    private string? _latestPath;
    private string? _pendingPath;
    private long _lastLength = -1;
    private DateTime _lastWriteUtc = DateTime.MinValue;
    private CodexActivityKind _parsedKind = CodexActivityKind.Idle;
    private CodexActivitySnapshot? _published;
    private bool _dirty = true;
    private bool _started;

    public event Action<CodexActivitySnapshot>? Updated;

    public CodexActivityMonitor(string? sessionsRoot = null)
    {
        _sessionsRoot = sessionsRoot ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex", "sessions");
        _timer.Tick += (_, _) => Poll();
    }

    public void Start()
    {
        if (_started) return;
        _started = true;
        Publish(new CodexActivitySnapshot(CodexActivityKind.Detecting, "检测中", Detail: "正在读取本机 Codex 会话"));
        EnsureWatcher();
        _timer.Start();
        Poll();
    }

    private void EnsureWatcher()
    {
        if (_watcher is not null || !Directory.Exists(_sessionsRoot)) return;
        try
        {
            _latestPath = Directory.EnumerateFiles(_sessionsRoot, "*.jsonl", SearchOption.AllDirectories)
                .Select(path => new FileInfo(path))
                .OrderByDescending(file => file.LastWriteTimeUtc)
                .Select(file => file.FullName)
                .FirstOrDefault();
            _watcher = new FileSystemWatcher(_sessionsRoot, "*.jsonl")
            {
                IncludeSubdirectories = true,
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size,
                EnableRaisingEvents = true,
            };
            _watcher.Changed += OnSessionChanged;
            _watcher.Created += OnSessionChanged;
            _watcher.Renamed += OnSessionRenamed;
            _watcher.Error += (_, _) => ResetWatcher();
            _dirty = true;
        }
        catch
        {
            _watcher?.Dispose();
            _watcher = null;
        }
    }

    private void OnSessionChanged(object sender, FileSystemEventArgs eventArgs)
    {
        lock (_gate)
        {
            _pendingPath = eventArgs.FullPath;
            _dirty = true;
        }
    }

    private void OnSessionRenamed(object sender, RenamedEventArgs eventArgs) => OnSessionChanged(sender, eventArgs);

    private void ResetWatcher()
    {
        lock (_gate)
        {
            _watcher?.Dispose();
            _watcher = null;
            _dirty = true;
        }
    }

    private void Poll()
    {
        EnsureWatcher();
        string? pending;
        bool dirty;
        lock (_gate)
        {
            pending = _pendingPath;
            _pendingPath = null;
            dirty = _dirty;
            _dirty = false;
        }

        if (!string.IsNullOrWhiteSpace(pending) && File.Exists(pending))
        {
            var pendingWrite = File.GetLastWriteTimeUtc(pending);
            if (_latestPath is null || pendingWrite >= File.GetLastWriteTimeUtc(_latestPath))
                _latestPath = pending;
        }

        if (string.IsNullOrWhiteSpace(_latestPath) || !File.Exists(_latestPath))
        {
            Publish(new CodexActivitySnapshot(CodexActivityKind.Idle, "空闲", Detail: "未发现活动会话"));
            return;
        }

        try
        {
            var info = new FileInfo(_latestPath);
            var changed = dirty || info.Length != _lastLength || info.LastWriteTimeUtc != _lastWriteUtc;
            if (changed)
            {
                _parsedKind = ReadLatestKind(_latestPath) ?? _parsedKind;
                _lastLength = info.Length;
                _lastWriteUtc = info.LastWriteTimeUtc;
            }

            var lastActivity = new DateTimeOffset(info.LastWriteTimeUtc, TimeSpan.Zero).ToLocalTime();
            var age = DateTimeOffset.Now - lastActivity;
            var kind = age <= ActiveWindow ? _parsedKind : CodexActivityKind.Idle;
            Publish(CreateSnapshot(kind, lastActivity));
        }
        catch
        {
            lock (_gate) _dirty = true;
            if (_published is null)
                Publish(new CodexActivitySnapshot(CodexActivityKind.Error, "状态不可用", Detail: "暂时无法读取会话"));
        }
    }

    private static CodexActivitySnapshot CreateSnapshot(CodexActivityKind kind, DateTimeOffset lastActivity) => kind switch
    {
        CodexActivityKind.Thinking => new(kind, "思考中", lastActivity, "正在分析请求或工具结果"),
        CodexActivityKind.Reasoning => new(kind, "推理中", lastActivity, "检测到 Codex 推理事件"),
        CodexActivityKind.Tool => new(kind, "执行工具", lastActivity, "正在运行本机工具"),
        CodexActivityKind.Responding => new(kind, "生成回答", lastActivity, "正在组织回复"),
        _ => new(CodexActivityKind.Idle, "空闲", lastActivity, "最近没有活动任务"),
    };

    private static CodexActivityKind? ReadLatestKind(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete, 16 * 1024, FileOptions.SequentialScan);
        var start = Math.Max(0, stream.Length - TailBytes);
        stream.Seek(start, SeekOrigin.Begin);
        using var reader = new StreamReader(stream, Encoding.UTF8, true, 16 * 1024, false);
        if (start > 0) reader.ReadLine();

        CodexActivityKind? latest = null;
        while (reader.ReadLine() is { } line)
        {
            var kind = ClassifyLine(line);
            if (kind.HasValue) latest = kind;
        }
        return latest;
    }

    internal static CodexActivityKind? ClassifyLine(string line)
    {
        if (string.IsNullOrWhiteSpace(line)) return null;
        try
        {
            using var document = JsonDocument.Parse(line);
            var root = document.RootElement;
            var type = root.TryGetProperty("type", out var typeElement) ? typeElement.GetString() : null;
            if (!root.TryGetProperty("payload", out var payload)) return null;
            var eventType = payload.TryGetProperty("type", out var eventElement) ? eventElement.GetString() : null;
            if (string.IsNullOrWhiteSpace(eventType)) return null;

            if (eventType is "task_complete" or "turn_aborted") return CodexActivityKind.Idle;
            if (eventType is "task_started" or "user_message") return CodexActivityKind.Thinking;
            if (eventType is "agent_reasoning" or "reasoning") return CodexActivityKind.Reasoning;
            if (eventType is "agent_message") return CodexActivityKind.Responding;
            if (eventType is "custom_tool_call" or "function_call" || eventType.EndsWith("_begin", StringComparison.Ordinal))
                return CodexActivityKind.Tool;
            if (eventType is "custom_tool_call_output" or "function_call_output" || eventType.EndsWith("_end", StringComparison.Ordinal))
                return CodexActivityKind.Thinking;
            if (type == "response_item" && eventType == "message"
                && payload.TryGetProperty("role", out var role))
                return role.GetString() == "assistant" ? CodexActivityKind.Responding : CodexActivityKind.Thinking;
            return null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private void Publish(CodexActivitySnapshot snapshot)
    {
        if (_published == snapshot) return;
        _published = snapshot;
        Updated?.Invoke(snapshot);
    }

    public void Dispose()
    {
        _timer.Dispose();
        _watcher?.Dispose();
    }
}
