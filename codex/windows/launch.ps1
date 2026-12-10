[CmdletBinding()]
param([switch]$Check, [switch]$Status, [switch]$Verify, [string]$Chat, [switch]$SelfTest, [switch]$Isolated,
      [switch]$Shortcut, [switch]$InPackage, [switch]$OverlayBanner)

$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'Codex Adaptive Effort'
$statusDir = Join-Path $root 'status'
if ($Isolated) {
    $isolation = Join-Path $root 'test-profile'
    $statusDir = Join-Path $isolation 'status'
}
$shim = Join-Path $PSScriptRoot 'shim.exe'

function Get-Connection {
    $file = Join-Path $statusDir 'connected.json'
    if (!(Test-Path -LiteralPath $file)) { return }
    try { $info = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json } catch { return }
    if (!$info.serverPid) { return }
    $server = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$info.serverPid)"
    if ($server.Name -eq 'codex.exe' -and $server.ParentProcessId -eq $info.pid) { return $info }
}

function Test-Elevated {
    $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# True when the signed-in desktop itself runs elevated, so no standard token exists.
function Test-AlwaysElevated {
    $policy = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction SilentlyContinue
    if ($policy -and $policy.EnableLUA -eq 0) { return $true }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    return ($sid -match '-500$' -and !($policy -and $policy.FilterAdministratorToken -eq 1))
}

function Get-UiState {
    $file = Join-Path $statusDir 'ui.json'
    if (Test-Path -LiteralPath $file) { try { Get-Content -Raw -LiteralPath $file | ConvertFrom-Json } catch {} }
}

function Get-TurnRecords {
    foreach ($name in 'turns.1.jsonl','turns.jsonl') {
        $file = Join-Path $statusDir $name
        if (Test-Path -LiteralPath $file) {
            Get-Content -LiteralPath $file | ForEach-Object { try { $_ | ConvertFrom-Json } catch {} }
        }
    }
}

# Compare what Auto Effort sent with the effort Codex saved for each turn.
function Compare-TurnRecords {
    $records = @(Get-TurnRecords)
    $id = $Chat
    if (!$id) { $id = ($records | Select-Object -Last 1).threadId }
    if (!$id) { Write-Output 'No routed turns are recorded yet.'; return }
    $mine = @($records | Where-Object threadId -eq $id)
    Write-Output "Chat $id | $($mine.Count) routed turn(s) recorded by Auto Effort"
    $codexHome = $env:CODEX_HOME
    if (!$codexHome) { $codexHome = Join-Path $env:USERPROFILE '.codex' }
    $rollout = Get-ChildItem -LiteralPath (Join-Path $codexHome 'sessions') -Recurse -File -Filter "*$id*.jsonl" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (!$rollout) { Write-Output 'Codex has no saved session file for this chat.'; return }
    $saved = @(Get-Content -LiteralPath $rollout.FullName | ForEach-Object {
        try { $line = $_ | ConvertFrom-Json } catch { return }
        if ($line.type -ne 'turn_context') { return }
        $p = $line.payload
        $effort = $p.effort
        if (!$effort) { $effort = $p.reasoning_effort }
        if (!$effort -and $p.collaboration_mode) { $effort = $p.collaboration_mode.settings.reasoning_effort }
        [pscustomobject]@{ turnId = $p.turn_id; effort = $effort; model = $p.model; time = $line.timestamp }
    })
    Write-Output "Saved turns in $($rollout.Name): $($saved.Count)"
    $matched = 0; $mismatched = 0
    foreach ($turn in $saved) {
        $sent = $mine | Where-Object { $_.turnId -and $_.turnId -eq $turn.turnId } | Select-Object -Last 1
        $verdict = 'not routed'
        if ($sent) {
            if ($sent.effort -eq $turn.effort) { $verdict = 'match'; $matched++ } else { $verdict = "MISMATCH (sent $($sent.effort))"; $mismatched++ }
        }
        '{0}    {1,-7}  {2}  {3}' -f $turn.time, $turn.effort, $turn.turnId, $verdict
    }
    Write-Output "Matched $matched, mismatched $mismatched, of $($mine.Count) routed turn(s)."
}

function Start-AdaptiveDesktop {
    if ($Status) {
        $info = Get-Connection
        if (!$info) { Write-Output 'Auto Effort is not connected to the desktop.'; return }
        $since = [DateTimeOffset]$info.started
        Write-Output "Auto Effort connected since $($since.LocalDateTime)."
        $chats = Get-ChildItem -LiteralPath $statusDir -File | Where-Object {
            $_.Name -match '^[a-f0-9-]{36}$' -and $_.LastWriteTimeUtc -ge $since.UtcDateTime
        } | Sort-Object LastWriteTime -Descending | Select-Object -First 10
        $ui = Get-UiState
        if ($ui) {
            $page = ''
            if ($ui.page) { $page = " | composers $($ui.page.roots), banners $($ui.page.banners), label '$($ui.page.label)'" }
            Write-Output "Composer banner: $($ui.mode)$page"
        }
        if (!$chats) { Write-Output 'Waiting for a local Work prompt.'; return }
        Write-Output 'Last accepted effort by chat, newest first'
        foreach ($chat in $chats) {
            '{0:HH:mm:ss}    {1}    {2}' -f $chat.LastWriteTime, $chat.Name.Substring(0,8), (Get-Content -LiteralPath $chat.FullName)
        }
        $turns = @(Get-TurnRecords | Where-Object { [DateTimeOffset]$_.time -ge $since } | Select-Object -Last 10)
        if ($turns) {
            Write-Output 'Recent routed turns, oldest first'
            foreach ($turn in $turns) {
                '{0:HH:mm:ss}    {1}    {2,-7}  {3}  {4}' -f ([DateTimeOffset]$turn.time).LocalDateTime,
                    $turn.threadId.Substring(0,8), $turn.effort, $turn.event, $turn.turnId
            }
        }
        return
    }
    if ($Verify) { Compare-TurnRecords; return }
    $package = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
    if (!$package) { throw 'Could not find the Windows Codex package.' }
    $app = Join-Path $package.InstallLocation 'app\ChatGPT.exe'
    $resources = Join-Path $package.InstallLocation 'app\resources'
    $cli = Join-Path $resources 'codex.exe'
    $node = Join-Path $resources 'cua_node\bin\node.exe'
    $version = & $cli --version
    if ($package.Version.ToString() -ne '26.1201.5006.0' -or $version -ne 'codex-cli 0.174.0-alpha.17') {
        throw "Unverified Windows package $($package.Version) with $version. Open the standard app until this launcher is updated."
    }
    foreach ($file in @($app, $node, $shim, (Join-Path $PSScriptRoot 'runtime.cjs'), (Join-Path $PSScriptRoot 'ui-inject.cjs'), (Join-Path $PSScriptRoot 'ui-renderer.js'))) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing file $file. Reinstall Auto Effort." }
    }
    if ($Check) {
        Write-Output "Windows $($package.Version) | $version | bundled Node $(& $node --version)"
        return
    }
    $settings = @{
        AUTO_EFFORT_NODE = $node
        AUTO_EFFORT_CLI = $cli
        AUTO_EFFORT_FAMILY = $package.PackageFamilyName
        CODEX_CLI_PATH = $shim
        CODEX_ADAPTIVE_STATUS_DIR = $statusDir
    }
    if ($SelfTest) {
        $saved = @{}
        try {
            foreach ($key in $settings.Keys) {
                $saved[$key] = [Environment]::GetEnvironmentVariable($key)
                [Environment]::SetEnvironmentVariable($key, $settings[$key], 'Process')
            }
            & $node (Join-Path $PSScriptRoot 'test-routing.cjs') $shim
            if ($LASTEXITCODE -ne 0) { throw 'Auto Effort routing test failed.' }
        } finally {
            foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }
        }
        return
    }
    if (!$Isolated -and (Get-Process ChatGPT -ErrorAction SilentlyContinue | Where-Object Path -eq $app)) {
        if (Get-Connection) { Write-Output 'Auto Effort is already connected.'; return }
        throw 'Quit ChatGPT completely, including the system tray, then reopen Codex Adaptive Effort. The running app already has a server.'
    }
    if (!$InPackage) {
        # Chromium relaunches an elevated desktop through Explorer with a fresh
        # environment, which drops the Auto Effort app server. With UAC on, start
        # the shortcut through Explorer's standard token instead. With UAC off or
        # the built-in Administrator, Explorer is elevated too, so launch.ps1
        # passes --do-not-de-elevate in the package context instead.
        if ((Test-Elevated) -and !(Test-AlwaysElevated)) {
            $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Codex Adaptive Effort.lnk'
            if ($Isolated -or !(Test-Path -LiteralPath $link)) {
                throw 'Run Codex Adaptive Effort from a PowerShell window that is not elevated (not Run as administrator).'
            }
            Start-Process -FilePath (Join-Path $env:WINDIR 'explorer.exe') -ArgumentList ('"' + $link + '"')
            Write-Output 'Started Codex Adaptive Effort without administrator rights.'
            return
        }
        # A direct EXE launch loses Store identity and can open a separate sign-in profile.
        $params = '-NoProfile -WindowStyle Hidden -File "' + $PSCommandPath + '" -InPackage'
        if ($Isolated) { $params += ' -Isolated' }
        if ($Shortcut) { $params = '-InPackage' + $(if ($Isolated) { ' -Isolated' }) }
        if ($OverlayBanner) { $params += ' -OverlayBanner' }
        $powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
        if ($Shortcut) { $powershell = Join-Path $PSScriptRoot 'shortcut.exe' }
        Invoke-CommandInDesktopPackage -PackageFamilyName $package.PackageFamilyName -AppId App -Command $powershell -Args $params -PreventBreakaway
        return
    }
    [void][IO.Directory]::CreateDirectory($statusDir)
    Remove-Item -LiteralPath (Join-Path $statusDir 'ui.json') -ErrorAction SilentlyContinue
    # PowerShell must start ChatGPT.exe itself. Started from node.exe, the app
    # relaunches through Store activation and loses the Auto Effort environment.
    function New-DesktopStart([int]$Port) {
        $start = New-Object System.Diagnostics.ProcessStartInfo
        $start.UseShellExecute = $false
        $start.FileName = $app
        $start.WorkingDirectory = Split-Path $app
        foreach ($key in $settings.Keys) { $start.EnvironmentVariables[$key] = $settings[$key] }
        $arguments = @()
        if ($Port) { $arguments += "--remote-debugging-port=$Port" }
        # Keep this process and its environment; see the elevation note above.
        if (Test-Elevated) { $arguments += '--do-not-de-elevate' }
        if ($Isolated) {
            foreach ($key in @($start.EnvironmentVariables.Keys)) {
                if ($key -match '^CODEX_(APP_RUNTIME_CLI_PATH|THREAD_ID|SESSION_ID|APP_TOOLS_PIPE_PATH|TOOL_CALL_ID|MCP_PARENT_.*)$|^OPENAI_|API_KEY|TOKEN|SECRET') {
                    $start.EnvironmentVariables.Remove($key)
                }
            }
            $profileDir = Join-Path $isolation 'profile'
            $testHome = Join-Path $isolation 'home'
            [void][IO.Directory]::CreateDirectory($testHome)
            $start.EnvironmentVariables['CODEX_HOME'] = $testHome
            $start.EnvironmentVariables['CODEX_ELECTRON_USER_DATA_PATH'] = $profileDir
            $start.EnvironmentVariables['CODEX_ELECTRON_START_IN_BACKGROUND'] = '1'
            $arguments += '"--user-data-dir=' + $profileDir + '"', '--no-first-run'
            $start.WindowStyle = 'Hidden'
        }
        $start.Arguments = $arguments -join ' '
        return $start
    }
    $port = 0
    if (!$OverlayBanner) {
        # Pick a free loopback port. DevTools binds to 127.0.0.1 only.
        $probe = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 0)
        $probe.Start(); $port = $probe.LocalEndpoint.Port; $probe.Stop()
    }
    if ($Isolated) { Write-Output "Isolated profile at $isolation" }
    $desktop = [Diagnostics.Process]::Start((New-DesktopStart $port))
    Write-Output "Desktop process $($desktop.Id)"
    if ($port -and $desktop.WaitForExit(8000) -and !(Get-Connection)) {
        # This build refused the DevTools port. Start normally with the overlay.
        Write-Output "Desktop exited with code $($desktop.ExitCode) when DevTools was requested. Starting without it."
        $port = 0
        $desktop = [Diagnostics.Process]::Start((New-DesktopStart 0))
    }
    $info = $null
    for ($i = 0; $i -lt 60 -and !$info; $i++) {
        Start-Sleep -Milliseconds 500
        $info = Get-Connection
    }
    if (!$info) {
        $detail = ''
        if ($desktop.HasExited) { $detail = " The desktop process $($desktop.Id) exited with code $($desktop.ExitCode); another ChatGPT instance may still be running." }
        throw ('No Auto Effort connection was confirmed within 30 seconds.' + $detail + ' Open Work and run launch.ps1 -Status to check again.')
    }
    Write-Output "Connected to Windows app server $($info.serverPid) through relay $($info.pid)."
    $ui = $null
    if ($port) {
        $inject = New-Object System.Diagnostics.ProcessStartInfo
        $inject.UseShellExecute = $false
        $inject.CreateNoWindow = $true
        $inject.FileName = $node
        $inject.Arguments = '"' + (Join-Path $PSScriptRoot 'ui-inject.cjs') + '" ' + $port + ' ' + $desktop.Id
        $inject.EnvironmentVariables['CODEX_ADAPTIVE_STATUS_DIR'] = $statusDir
        $injector = [Diagnostics.Process]::Start($inject)
        for ($i = 0; $i -lt 60; $i++) {
            $ui = Get-UiState
            if ($ui.mode -in 'composer','unsupported','unavailable','exited') { break }
            Start-Sleep -Milliseconds 500
        }
    }
    Write-Output "Composer banner: $(if ($ui) { $ui.mode } else { 'overlay' })"
    if ($ui.mode -eq 'composer') {
        # Keep this package-context host alive for the desktop's lifetime.
        $injector.WaitForExit()
    } elseif (!$desktop.HasExited) {
        & (Join-Path $PSScriptRoot 'banner.ps1') -DesktopId $desktop.Id -StatusDir $statusDir
    }
}

try {
    if ($Shortcut -and $Status) {
        $summary = Start-AdaptiveDesktop | Out-String
        [void](New-Object -ComObject WScript.Shell).Popup($summary, 0, 'Codex Adaptive Effort', 64)
    } else { Start-AdaptiveDesktop }
} catch {
    if (!$Shortcut) { throw }
    $shell = New-Object -ComObject WScript.Shell
    [void]$shell.Popup($_.Exception.Message, 0, 'Codex Adaptive Effort', 48)
    exit 1
}
