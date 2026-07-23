using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Diagnostics;
using System.Text.Json;

namespace CodexUsageWin;

internal sealed class DashboardForm : Form
{
    private readonly ServerManager _server;
    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill, AllowExternalDrop = false };
    private bool _initialized;
    private bool _allowClose;

    public DashboardForm(ServerManager server)
    {
        _server = server;
        Text = AppIdentity.ProductName;
        Width = 1420;
        Height = 920;
        MinimumSize = new Size(880, 620);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(250, 250, 250);
        Icon = AppIcon.Load();
        Controls.Add(_webView);
        FormClosing += (_, eventArgs) =>
        {
            if (_allowClose) return;
            eventArgs.Cancel = true;
            Hide();
        };
    }

    public async Task ShowDashboardAsync()
    {
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
        if (_initialized)
        {
            _webView.CoreWebView2.Navigate(_server.BaseUrl);
            return;
        }

        var userData = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            AppIdentity.DataFolder, "WebView2");
        Directory.CreateDirectory(userData);
        var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: userData);
        await _webView.EnsureCoreWebView2Async(environment);
        _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
        _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
        _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
        _webView.CoreWebView2.NavigationStarting += (_, eventArgs) =>
        {
            if (eventArgs.Uri.StartsWith(_server.BaseUrl, StringComparison.OrdinalIgnoreCase)) return;
            eventArgs.Cancel = true;
        };
        _webView.CoreWebView2.WebMessageReceived += (_, eventArgs) =>
        {
            try
            {
                using var message = JsonDocument.Parse(eventArgs.TryGetWebMessageAsString());
                var root = message.RootElement;
                if (root.GetProperty("type").GetString() != "open-folder") return;
                var folderPath = root.GetProperty("path").GetString();
                if (string.IsNullOrWhiteSpace(folderPath) || !Directory.Exists(folderPath)) return;

                var startInfo = new ProcessStartInfo("explorer.exe") { UseShellExecute = true };
                startInfo.ArgumentList.Add(Path.GetFullPath(folderPath));
                Process.Start(startInfo);
            }
            catch { }
        };
        _webView.CoreWebView2.NewWindowRequested += (_, eventArgs) =>
        {
            eventArgs.Handled = true;
            try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(eventArgs.Uri) { UseShellExecute = true }); }
            catch { }
        };
        _initialized = true;
        _webView.CoreWebView2.Navigate(_server.BaseUrl);
    }

    public void CloseForExit()
    {
        _allowClose = true;
        Close();
    }
}
