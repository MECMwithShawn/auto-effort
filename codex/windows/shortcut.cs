using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class Shortcut
{
    [STAThread]
    private static int Main(string[] args)
    {
        foreach (string arg in args)
            if (arg != "-Status" && arg != "-InPackage" && arg != "-Isolated" && arg != "-OverlayBanner")
                return 2;

        var script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launch.ps1");
        var start = new ProcessStartInfo {
            FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
            Arguments = "-NoProfile -WindowStyle Hidden -File \"" + script + "\" -Shortcut " + String.Join(" ", args),
            UseShellExecute = false,
            CreateNoWindow = true
        };
        try {
            using (var process = Process.Start(start)) {
                process.WaitForExit();
                return process.ExitCode;
            }
        } catch (Exception error) {
            MessageBox.Show(error.Message, "Codex Adaptive Effort");
            return 1;
        }
    }
}
