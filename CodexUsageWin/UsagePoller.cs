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
    private CostSummary? _lastCosts;
    private ExchangeRateInfo? _lastExchangeRate;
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
            await TryRefreshStoreAsync();
            var usageTask = _http.GetFromJsonAsync<UsageSnapshot>($"{_baseUrl()}/api/usage?from={from}&to={to}");
            var costsTask = TryReadCostsAsync(from, to);
            var value = await usageTask;
            var costResponse = await costsTask;
            if (costResponse?.Limits is not null) _lastLimits = costResponse.Limits;
            if (costResponse?.Costs is not null) _lastCosts = costResponse.Costs;
            if (costResponse?.ExchangeRate is not null) _lastExchangeRate = costResponse.ExchangeRate;
            if (value is not null)
            {
                value.Limits = _lastLimits;
                value.Costs = _lastCosts;
                value.ExchangeRate = _lastExchangeRate;
                Updated?.Invoke(value);
            }
        }
        catch { }
        finally { _polling = false; }
    }

    private async Task TryRefreshStoreAsync()
    {
        try
        {
            using var content = new StringContent("");
            await _http.PostAsync($"{_baseUrl()}/api/refresh?wait=1", content);
        }
        catch
        {
            // Keep the last trusted snapshot when an incremental scan is temporarily unavailable.
        }
    }

    private async Task<CostApiResponse?> TryReadCostsAsync(string from, string to)
    {
        try
        {
            return await _http.GetFromJsonAsync<CostApiResponse>(
                $"{_baseUrl()}/api/costs?from={from}&to={to}");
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
    [JsonIgnore] public CostSummary? Costs { get; set; }
    [JsonIgnore] public ExchangeRateInfo? ExchangeRate { get; set; }
}

internal sealed class CostApiResponse
{
    [JsonPropertyName("limits")] public CodexLimits? Limits { get; set; }
    [JsonPropertyName("costs")] public CostSummary? Costs { get; set; }
    [JsonPropertyName("exchangeRate")] public ExchangeRateInfo? ExchangeRate { get; set; }
}

internal sealed class CostSummary
{
    [JsonPropertyName("quotaCycle")] public CostPeriod? QuotaCycle { get; set; }
    [JsonPropertyName("sevenDays")] public CostPeriod? SevenDays { get; set; }
    [JsonPropertyName("weeklyEquivalent")] public WeeklyEquivalent? WeeklyEquivalent { get; set; }
}

internal sealed class WeeklyEquivalent
{
    [JsonPropertyName("totalUsd")] public double TotalUsd { get; set; }
    [JsonPropertyName("lowerUsd")] public double LowerUsd { get; set; }
    [JsonPropertyName("upperUsd")] public double UpperUsd { get; set; }
}

internal sealed class CostPeriod
{
    [JsonPropertyName("totalUsd")] public double TotalUsd { get; set; }
    [JsonPropertyName("unpricedTokens")] public long UnpricedTokens { get; set; }
    [JsonPropertyName("resetAt")] public DateTimeOffset? ResetAt { get; set; }
}

internal sealed class ExchangeRateInfo
{
    [JsonPropertyName("rate")] public double? Rate { get; set; }
    [JsonPropertyName("asOf")] public string? AsOf { get; set; }
    [JsonPropertyName("stale")] public bool Stale { get; set; }
}

internal sealed class CodexLimits
{
    [JsonPropertyName("fiveHour")] public RateLimitWindow? FiveHour { get; set; }
    [JsonPropertyName("sevenDay")] public RateLimitWindow? SevenDay { get; set; }
}

internal sealed class RateLimitWindow
{
    [JsonPropertyName("usedPercent")] public double? UsedPercent { get; set; }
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
