using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace CodexUsageWin;

internal sealed class UsagePoller : IDisposable
{
    private readonly Func<string> _baseUrl;
    private readonly HttpClient _http = new(new HttpClientHandler { UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(5),
    };
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 10_000 };
    private CodexLimits? _lastLimits;
    private bool _polling;

    public event Action<UsageSnapshot>? Updated;

    public UsagePoller(Func<string> baseUrl)
    {
        _baseUrl = baseUrl;
        _timer.Tick += async (_, _) => await PollAsync();
    }

    public void Start()
    {
        _timer.Start();
        _ = PollAsync();
    }

    public async Task PollAsync()
    {
        if (_polling) return;
        _polling = true;
        try
        {
            var today = DateTime.Today;
            var from = today.AddDays(-29).ToString("yyyy-MM-dd");
            var to = today.ToString("yyyy-MM-dd");
            var usageTask = _http.GetFromJsonAsync<UsageSnapshot>($"{_baseUrl()}/api/usage?from={from}&to={to}");
            var limitsTask = TryReadLimitsAsync();
            var value = await usageTask;
            var limits = await limitsTask;
            if (limits is not null) _lastLimits = limits;
            if (value is not null)
            {
                value.Limits = _lastLimits;
                Updated?.Invoke(value);
            }
        }
        catch { }
        finally { _polling = false; }
    }

    private async Task<CodexLimits?> TryReadLimitsAsync()
    {
        try
        {
            return await _http.GetFromJsonAsync<CodexLimits>($"{_baseUrl()}/api/limits");
        }
        catch
        {
            return null;
        }
    }

    public void Dispose()
    {
        _timer.Dispose();
        _http.Dispose();
    }
}

internal sealed class UsageSnapshot
{
    [JsonPropertyName("status")] public string Status { get; set; } = "idle";
    [JsonPropertyName("totals")] public TokenTotals Totals { get; set; } = new();
    [JsonPropertyName("projectCount")] public int ProjectCount { get; set; }
    [JsonPropertyName("sessionCount")] public int SessionCount { get; set; }
    [JsonPropertyName("projects")] public List<ProjectUsage> Projects { get; set; } = [];
    [JsonIgnore] public CodexLimits? Limits { get; set; }
}

internal sealed class CodexLimits
{
    [JsonPropertyName("fiveHour")] public RateLimitWindow? FiveHour { get; set; }
    [JsonPropertyName("sevenDay")] public RateLimitWindow? SevenDay { get; set; }
}

internal sealed class RateLimitWindow
{
    [JsonPropertyName("remainingPercent")] public double? RemainingPercent { get; set; }
    [JsonPropertyName("resetAt")] public DateTimeOffset? ResetAt { get; set; }
    [JsonPropertyName("windowMinutes")] public double? WindowMinutes { get; set; }
}

internal sealed class ProjectUsage
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("totals")] public TokenTotals Totals { get; set; } = new();
}

internal sealed class TokenTotals
{
    [JsonPropertyName("input_tokens")] public long Input { get; set; }
    [JsonPropertyName("cached_input_tokens")] public long Cached { get; set; }
    [JsonPropertyName("cache_creation_input_tokens")] public long CacheCreation { get; set; }
    [JsonPropertyName("output_tokens")] public long Output { get; set; }
    [JsonPropertyName("reasoning_output_tokens")] public long Reasoning { get; set; }
    [JsonPropertyName("total_tokens")] public long Total { get; set; }
}
