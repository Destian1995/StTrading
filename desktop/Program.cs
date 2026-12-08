using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Ordivelto")]
[assembly: AssemblyProduct("Ordivelto")]
[assembly: AssemblyDescription("Торговый демо-терминал Ordivelto")]

internal static class Program
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string className, string windowName);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    [STAThread]
    private static void Main()
    {
        bool firstInstance;
        using (var instance = new Mutex(true, @"Local\Ordivelto.Desktop", out firstInstance))
        {
            if (!firstInstance)
            {
                var existing = FindWindow(null, "Ordivelto");
                if (existing != IntPtr.Zero)
                {
                    if (IsIconic(existing)) ShowWindow(existing, 9);
                    SetForegroundWindow(existing);
                }
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new TerminalWindow());
        }
    }
}

internal sealed class TerminalWindow : Form
{
    private static readonly Uri Terminal = new Uri("http://127.0.0.1:4173/");
    private static readonly Color CanvasColor = Color.FromArgb(12, 17, 27);
    private readonly string workspace = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", ".."));
    private readonly WebView2 web = new WebView2();
    private readonly TableLayoutPanel loading = new TableLayoutPanel();
    private readonly Label status = new Label();
    private readonly Button retry = new Button();

    public TerminalWindow()
    {
        Text = "Ordivelto";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = CanvasColor;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1440, 900);
        MinimumSize = new Size(400, 460);
        AutoScaleMode = AutoScaleMode.Dpi;

        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = CanvasColor;
        Controls.Add(web);

        loading.Dock = DockStyle.Fill;
        loading.BackColor = CanvasColor;
        loading.RowCount = 4;
        loading.ColumnCount = 1;
        loading.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        loading.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        loading.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        loading.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        status.AutoSize = true;
        status.MaximumSize = new Size(520, 0);
        status.Margin = new Padding(26, 8, 26, 14);
        status.Anchor = AnchorStyles.None;
        status.TextAlign = ContentAlignment.MiddleCenter;
        status.Font = new Font("Segoe UI", 13);
        status.ForeColor = Color.FromArgb(233, 238, 248);
        loading.Controls.Add(status, 0, 1);
        retry.Text = "Повторить";
        retry.AutoSize = true;
        retry.Anchor = AnchorStyles.None;
        retry.Visible = false;
        retry.Click += async (sender, args) => await OpenTerminal();
        loading.Controls.Add(retry, 0, 2);
        Controls.Add(loading);
        loading.BringToFront();

        Shown += async (sender, args) => await OpenTerminal();
    }

    private async Task OpenTerminal()
    {
        status.Text = "Запускается Ordivelto…";
        retry.Visible = false;
        WriteStatus("starting");
        try
        {
            await Task.Run((Action)StartServer);
            if (IsDisposed) return;
            web.Visible = true;
            loading.BringToFront();
            if (web.CoreWebView2 == null)
            {
                var profile = Path.Combine(workspace, ".data", "desktop-profile");
                WriteStatus("creating runtime");
                var environment = await CoreWebView2Environment.CreateAsync(null, profile);
                if (IsDisposed) return;
                WriteStatus("initializing view");
                await web.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                var core = web.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.NavigationStarting += (sender, args) =>
                {
                    Uri destination;
                    if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out destination) || !IsTerminal(destination))
                        args.Cancel = true;
                };
                core.NewWindowRequested += (sender, args) => args.Handled = true;
                core.NavigationCompleted += (sender, args) =>
                {
                    if (args.IsSuccess && web.Source != null && IsTerminal(web.Source))
                    {
                        web.Visible = true;
                        loading.Visible = false;
                        web.Focus();
                        WriteStatus("ready");
                    }
                    else if (args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    {
                        ShowError("Страница терминала не загрузилась (" + args.WebErrorStatus + ").");
                    }
                };
            }
            WriteStatus("loading terminal");
            web.CoreWebView2.Navigate(Terminal.AbsoluteUri);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowError("Для окна Ordivelto нужен установленный Microsoft Edge WebView2 Runtime.");
        }
        catch (Exception error)
        {
            if (!IsDisposed) ShowError(error.Message);
        }
    }

    private void StartServer()
    {
        var launcher = Path.Combine(workspace, "launch.mjs");
        const string mode = "--server-only";
        var info = new ProcessStartInfo
        {
            FileName = "node.exe",
            Arguments = "\"" + launcher + "\" " + mode,
            WorkingDirectory = workspace,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardError = true,
            StandardErrorEncoding = System.Text.Encoding.UTF8
        };
        using (var process = Process.Start(info))
        {
            var errors = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(35000))
            {
                process.Kill();
                throw new InvalidOperationException("Сервер не ответил вовремя. Повторите запуск.");
            }
            if (process.ExitCode == 0) return;
            var reason = errors.GetAwaiter().GetResult().Trim();
            throw new InvalidOperationException(reason.Length == 0 ? "Не удалось запустить локальный сервер." : reason);
        }
    }

    private static bool IsTerminal(Uri uri)
    {
        return uri.Scheme == Terminal.Scheme && uri.Host == Terminal.Host && uri.Port == Terminal.Port;
    }

    private void ShowError(string reason)
    {
        status.Text = reason;
        web.Visible = false;
        loading.Visible = true;
        retry.Visible = true;
        WriteStatus("error " + reason);
    }

    private void WriteStatus(string message)
    {
        try
        {
            var directory = Path.Combine(workspace, ".data");
            Directory.CreateDirectory(directory);
            File.WriteAllText(Path.Combine(directory, "desktop-status.txt"), DateTimeOffset.Now.ToString("o") + " " + message);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}
