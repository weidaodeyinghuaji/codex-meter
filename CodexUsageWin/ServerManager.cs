using System.Diagnostics;
using System.Net;
using System.Net.Sockets;

namespace CodexUsageWin;

internal sealed class ServerManager : IDisposable
{
    private readonly HttpClient _http = new(new HttpClientHandler { UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(3),
    };
    private readonly JobObject _job = new();
    private Process? _process;

    public int Port { get; private set; }
    public string BaseUrl => $"http://127.0.0.1:{Port}";
    public string? LastError { get; private set; }
    public bool IsRunning => _process is { HasExited: false };

    public async Task<bool> StartAsync()
    {
        if (IsRunning) return true;
        Port = ReservePort();
        var root = AppContext.BaseDirectory;
        var nodePath = Path.Combine(root, "server", "node.exe");
        var serverPath = Path.Combine(root, "server", "src", "codex-usage", "server.js");
        if (!File.Exists(nodePath) || !File.Exists(serverPath))
        {
            LastError = "缺少内置服务文件，请重新解压完整软件包。";
            return false;
        }

        try
        {
            var startInfo = new ProcessStartInfo
            {
                FileName = nodePath,
                WorkingDirectory = Path.Combine(root, "server"),
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            startInfo.ArgumentList.Add(serverPath);
            startInfo.ArgumentList.Add("--port");
            startInfo.ArgumentList.Add(Port.ToString());
            _process = Process.Start(startInfo);
            if (_process is null) throw new InvalidOperationException("无法启动内置服务");
            _job.Assign(_process.Handle);

            for (var attempt = 0; attempt < 40; attempt++)
            {
                if (_process.HasExited)
                {
                    LastError = await _process.StandardError.ReadToEndAsync();
                    return false;
                }
                try
                {
                    using var response = await _http.GetAsync($"{BaseUrl}/api/health");
                    if (response.IsSuccessStatusCode) return true;
                }
                catch { }
                await Task.Delay(150);
            }
            LastError = "本地统计服务启动超时。";
            return false;
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            return false;
        }
    }

    public async Task RefreshAsync()
    {
        if (!IsRunning) return;
        try
        {
            using var content = new StringContent("");
            await _http.PostAsync($"{BaseUrl}/api/refresh", content);
        }
        catch { }
    }

    private static int ReservePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    public void Dispose()
    {
        _http.Dispose();
        if (_process is { HasExited: false })
        {
            try { _process.Kill(entireProcessTree: true); }
            catch { }
        }
        _process?.Dispose();
        _job.Dispose();
    }
}
