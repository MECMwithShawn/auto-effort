param([switch]$PinToTaskbar = $true)
# Install for this user without changing the Store package or global CLI settings.
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:LOCALAPPDATA 'Programs\Codex Adaptive Effort'
$windows = Join-Path $base 'windows'
$codex = Split-Path $PSScriptRoot
$ps = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$launcher = Join-Path $windows 'launch.ps1'
if (Get-Process shim -ErrorAction SilentlyContinue | Where-Object Path -eq (Join-Path $windows 'shim.exe')) {
    throw 'Quit the running Adaptive Effort desktop before reinstalling.'
}
[void][IO.Directory]::CreateDirectory($windows)
& (Join-Path $PSScriptRoot 'build.ps1') -OutputDirectory $windows
foreach ($file in 'desktop-runtime.cjs','relay.cjs','policy.cjs','router.cjs','queue.cjs','build-command.cjs') {
    Copy-Item -LiteralPath (Join-Path $codex $file) -Destination $base -Force
}
Copy-Item -LiteralPath (Join-Path (Split-Path $codex) 'LICENSE') -Destination $base -Force
foreach ($file in 'launch.ps1','runtime.cjs','test-routing.cjs','banner.ps1','ui-inject.cjs','ui-renderer.js') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $windows -Force
}
& $ps -NoProfile -File $launcher -Check
if ($LASTEXITCODE -ne 0) { throw 'Windows app compatibility check failed.' }
& $ps -NoProfile -File $launcher -SelfTest
if ($LASTEXITCODE -ne 0) { throw 'The installed Windows bridge failed its routing test.' }

& (Join-Path $PSScriptRoot 'install-shortcuts.ps1') -PinToTaskbar:$PinToTaskbar
