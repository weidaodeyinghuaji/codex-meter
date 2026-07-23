namespace CodexUsageWin;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        using var singleInstance = new Mutex(true, "Local.CodexMeter.SingleInstance", out var createdNew);
        if (!createdNew)
        {
            MessageBox.Show($"{AppIdentity.ProductName} 已经在运行，请查看任务栏托盘。", AppIdentity.ProductName,
                MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new TrayAppContext());
    }
}
