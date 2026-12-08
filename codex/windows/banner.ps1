param([int]$DesktopId, [string]$StatusDir)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class EffortBanner : Form {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    struct Rect { public int left,top,right,bottom; }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x080800A0; return p; }
    }
    public void Follow(uint desktop) {
        IntPtr h = GetForegroundWindow();
        uint id; Rect r;
        GetWindowThreadProcessId(h, out id);
        if (id != desktop || IsIconic(h) || !GetWindowRect(h,out r) || r.right-r.left<600 || r.bottom-r.top<300) {
            Hide(); return;
        }
        Left = (r.left+r.right-Width)/2;
        Top = Math.Max(Screen.FromHandle(h).Bounds.Top+5,r.top+10);
        if (!Visible) Show();
    }
}
'@
$window = New-Object EffortBanner
$window.FormBorderStyle = 'None'
$window.ShowInTaskbar = $false
$window.TopMost = $true
$window.Size = New-Object Drawing.Size(250,24)
$window.BackColor = [Drawing.ColorTranslator]::FromHtml('#08785e')
$label = New-Object Windows.Forms.Label
$label.Dock = 'Fill'
$label.TextAlign = 'MiddleCenter'
$label.ForeColor = [Drawing.Color]::White
$label.Font = New-Object Drawing.Font('Segoe UI',10,[Drawing.FontStyle]::Bold)
$window.Controls.Add($label)
$desktop = Get-Process -Id $DesktopId
$tick = 0
$connected = $false
try {
    while (!$desktop.HasExited) {
        if ($tick++ % 5 -eq 0) {
            $connected = $false
            try {
                $info = Get-Content -Raw -LiteralPath (Join-Path $StatusDir 'connected.json') | ConvertFrom-Json
                $connected = (Get-Process -Id $info.serverPid).Name -eq 'codex' -and (Get-Process -Id $info.pid).Name -eq 'node'
                $latest = Get-ChildItem -LiteralPath $StatusDir -File | Where-Object {
                    $_.Name -match '^[a-f0-9-]{36}$' -and $_.LastWriteTimeUtc -ge ([DateTimeOffset]$info.started).UtcDateTime
                } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
                $text = 'Auto effort'
                if ($latest) { $text = 'Last effort: ' + (Get-Content -LiteralPath $latest.FullName) }
                $label.Text = "$([char]0x2b22)  C O D E X  $([char]0x2b22)     $text"
            } catch { $connected = $false }
        }
        if ($connected) { $window.Follow($DesktopId) } else { $window.Hide() }
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 180
    }
} finally { $window.Dispose() }
