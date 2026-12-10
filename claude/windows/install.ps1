<#
.SYNOPSIS
Installs Auto Effort for Claude Code for this Windows user and pins the Claude
desktop app to the taskbar.

.DESCRIPTION
The plugins are installed at user scope, so every Claude Code session this user
opens (terminal or the desktop app's Code tab) loads them. The taskbar pin is
the normal Claude app: no special launcher is needed.

Windows does not let a script pin an app directly. The installer applies a
one-entry taskbar layout rule for this user, restarts Explorer so the pin
appears, then removes the rule again. Writing the rule needs administrator
approval (one UAC prompt). Existing pins are kept.

.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1

.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -NoPin
#>
param(
    [switch]$NoPin,
    [switch]$PinOnly
)
$ErrorActionPreference = 'Stop'
$marketplace = 'MECMwithShawn/auto-effort'
$plugin = 'auto-effort@auto-effort'

function Find-ClaudeCode {
    $candidates = @(Join-Path $env:USERPROFILE '.local\bin\claude.exe')
    $onPath = Get-Command claude.exe -CommandType Application -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -notlike '*\WindowsApps\*' } | Select-Object -First 1
    if ($onPath) { $candidates += $onPath.Source }
    # The desktop app carries its own copy of Claude Code.
    foreach ($root in (Join-Path $env:LOCALAPPDATA 'Claude-Data\*\claude-code'), (Join-Path $env:APPDATA 'Claude\claude-code')) {
        $candidates += Get-ChildItem -Path (Join-Path $root '*\*\claude.exe') -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending | ForEach-Object FullName
    }
    $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
}

function Invoke-Claude {
    # Native stderr must not stop the script under Windows PowerShell 5.1.
    $ErrorActionPreference = 'Continue'
    $text = (& $script:claude @args 2>&1 | ForEach-Object { "$_" } | Out-String).Trim()
    [pscustomobject]@{ Code = $LASTEXITCODE; Text = $text }
}

# Claude Code fetches a GitHub marketplace with Git. Without Git, download the
# repository as a zip and add that folder instead; rerun the installer to update.
function Get-MarketplaceSource {
    if (Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue) { return $marketplace }
    Write-Output 'Git was not found, so the plugins are downloaded as a zip instead.' | Out-Host
    $folder = Join-Path $env:LOCALAPPDATA 'auto-effort'
    $zip = Join-Path $folder 'auto-effort.zip'
    $unpacked = Join-Path $folder 'unpack'
    $target = Join-Path $folder 'marketplace'
    [void][IO.Directory]::CreateDirectory($folder)
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri "https://github.com/$marketplace/archive/refs/heads/main.zip" -OutFile $zip -UseBasicParsing
    Remove-Item -LiteralPath $unpacked, $target -Recurse -Force -ErrorAction SilentlyContinue
    Expand-Archive -LiteralPath $zip -DestinationPath $unpacked
    Move-Item -LiteralPath (Get-ChildItem -LiteralPath $unpacked -Directory | Select-Object -First 1).FullName -Destination $target
    Remove-Item -LiteralPath $zip, $unpacked -Recurse -Force
    $target
}

function Install-Plugins {
    $script:claude = Find-ClaudeCode
    if (-not $script:claude) {
        throw 'Claude Code was not found. Install the Claude desktop app or Claude Code first, then run this again.'
    }
    Write-Output "Using $script:claude"
    $known = (Invoke-Claude plugin marketplace list).Text
    if ($known -match [regex]::Escape($marketplace)) {
        [void](Invoke-Claude plugin marketplace update auto-effort)
    } elseif ($known -match [regex]::Escape((Join-Path $env:LOCALAPPDATA 'auto-effort\marketplace'))) {
        [void](Get-MarketplaceSource)
        [void](Invoke-Claude plugin marketplace update auto-effort)
    } else {
        $r = Invoke-Claude plugin marketplace add (Get-MarketplaceSource)
        if ($r.Code -ne 0) { throw "Could not add the marketplace:`n$($r.Text)" }
    }
    if ((Invoke-Claude plugin list).Text -match [regex]::Escape($plugin)) {
        $r = Invoke-Claude plugin update $plugin
        if ($r.Code -ne 0) { Write-Warning "Update check failed; the installed copy is kept.`n$($r.Text)" }
    } else {
        $r = Invoke-Claude plugin install $plugin
        if ($r.Code -ne 0) { throw "Could not install the plugin:`n$($r.Text)" }
    }
    $list = (Invoke-Claude plugin list).Text
    if ($list -notmatch [regex]::Escape($plugin)) { throw "The plugin is not listed after installing:`n$list" }
    Write-Output 'Auto Effort and Window Badge are installed for this user.'
}

# The pin entries in the right-click menu, in this Windows display language.
function Get-ShellText([uint32]$id) {
    if (-not ('AutoEffort.Native' -as [type])) {
        Add-Type -Namespace AutoEffort -Name Native -MemberDefinition @'
[DllImport("kernel32", CharSet = CharSet.Unicode)] public static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
[DllImport("user32", CharSet = CharSet.Unicode)] public static extern int LoadString(IntPtr module, uint id, System.Text.StringBuilder text, int size);
'@
    }
    $module = [AutoEffort.Native]::LoadLibraryEx((Join-Path $env:WINDIR 'System32\shell32.dll'), [IntPtr]::Zero, 2)
    $text = New-Object System.Text.StringBuilder 260
    [void][AutoEffort.Native]::LoadString($module, $id, $text, 260)
    $text.ToString().Replace('&', '')
}

function Get-ClaudeVerbs($appId) {
    $apps = (New-Object -ComObject Shell.Application).Namespace('shell:AppsFolder')
    $item = $apps.Items() | Where-Object { $_.Path -eq $appId } | Select-Object -First 1
    if ($item) { @($item.Verbs()) } else { @() }
}

function Test-Pinned($appId) {
    @(Get-ClaudeVerbs $appId | Where-Object { $_.Name.Replace('&', '') -eq $script:unpinText }).Count -gt 0
}

function Wait-Pinned($appId, $seconds) {
    $until = (Get-Date).AddSeconds($seconds)
    do {
        if (Test-Pinned $appId) { return $true }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $until)
    $false
}

function Write-ManualPin($why) {
    Write-Warning "$why Pin it yourself: open Start, find Claude, right-click it and choose Pin to taskbar."
}

function Add-TaskbarPin {
    $app = Get-StartApps | Where-Object { $_.Name -eq 'Claude' } | Select-Object -First 1
    if (-not $app) {
        Write-ManualPin 'The Claude desktop app was not found in the Start menu, so nothing was pinned.'
        return
    }
    $appId = $app.AppID
    $script:unpinText = Get-ShellText 5387
    if (Test-Pinned $appId) {
        Write-Output 'Claude is already pinned to the taskbar.'
        return
    }

    # Older Windows builds still let a script use the menu entry.
    $pinText = Get-ShellText 5386
    $verb = Get-ClaudeVerbs $appId | Where-Object { $_.Name.Replace('&', '') -eq $pinText } | Select-Object -First 1
    if ($verb) {
        $verb.DoIt()
        if (Wait-Pinned $appId 6) {
            Write-Output 'Pinned Claude to the taskbar.'
            return
        }
    }

    foreach ($hive in 'HKCU', 'HKLM') {
        $existing = Get-ItemProperty -Path "${hive}:\Software\Policies\Microsoft\Windows\Explorer" -Name StartLayoutFile -ErrorAction SilentlyContinue
        if ($existing) {
            Write-ManualPin 'This PC already has a managed Start or taskbar layout, which the installer leaves alone.'
            return
        }
    }

    $folder = Join-Path $env:LOCALAPPDATA 'auto-effort'
    [void][IO.Directory]::CreateDirectory($folder)
    $layout = Join-Path $folder 'taskbar-pin.xml'
    $flag = Join-Path $folder 'taskbar-pin.done'
    Remove-Item -LiteralPath $flag -ErrorAction SilentlyContinue
    if ($appId -like '*!*') {
        $entry = '<taskbar:UWA AppUserModelID="{0}" />' -f [Security.SecurityElement]::Escape($appId)
    } else {
        $entry = '<taskbar:DesktopApp DesktopApplicationID="{0}" />' -f [Security.SecurityElement]::Escape($appId)
    }
    @"
<?xml version="1.0" encoding="utf-8"?>
<LayoutModificationTemplate
    xmlns="http://schemas.microsoft.com/Start/2014/LayoutModification"
    xmlns:defaultlayout="http://schemas.microsoft.com/Start/2014/FullDefaultLayout"
    xmlns:taskbar="http://schemas.microsoft.com/Start/2014/TaskbarLayout"
    Version="1">
  <CustomTaskbarLayoutCollection>
    <defaultlayout:TaskbarLayout>
      <taskbar:TaskbarPinList>
        $entry
      </taskbar:TaskbarPinList>
    </defaultlayout:TaskbarLayout>
  </CustomTaskbarLayoutCollection>
</LayoutModificationTemplate>
"@ | Set-Content -LiteralPath $layout -Encoding UTF8

    # The rule lives under this user's policy key, which only an administrator
    # can write. The helper sets it, waits for the pin, and removes it again.
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $helper = @'
$key = 'Registry::HKEY_USERS\{0}\Software\Policies\Microsoft\Windows\Explorer'
$made = -not (Test-Path $key)
if ($made) {{ New-Item $key -Force | Out-Null }}
New-ItemProperty $key -Name StartLayoutFile -Value '{1}' -PropertyType ExpandString -Force | Out-Null
New-ItemProperty $key -Name LockedStartLayout -Value 1 -PropertyType DWord -Force | Out-Null
'set' | Set-Content '{2}.set'
$until = (Get-Date).AddSeconds(120)
while (-not (Test-Path '{2}') -and (Get-Date) -lt $until) {{ Start-Sleep -Seconds 1 }}
Remove-ItemProperty $key -Name StartLayoutFile, LockedStartLayout -ErrorAction SilentlyContinue
if ($made -and -not (Get-Item $key).Property -and -not (Get-ChildItem $key)) {{ Remove-Item $key }}
Remove-Item '{2}.set' -ErrorAction SilentlyContinue
'@ -f $sid, $layout.Replace("'", "''"), $flag.Replace("'", "''")
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($helper))
    Write-Output 'Approve the administrator prompt to pin Claude. The taskbar will blink once while Explorer restarts.'
    try {
        Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden `
            -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded
    } catch {
        Write-ManualPin 'The administrator prompt was declined.'
        return
    }
    try {
        $until = (Get-Date).AddSeconds(30)
        while (-not (Test-Path -LiteralPath "$flag.set") -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 500 }
        if (-not (Test-Path -LiteralPath "$flag.set")) {
            Write-ManualPin 'The taskbar rule could not be written.'
            return
        }
        Stop-Process -Name explorer -Force
        # Windows restarts Explorer by itself; start it only if that did not happen.
        $until = (Get-Date).AddSeconds(15)
        do { Start-Sleep -Seconds 3 } while (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue) -and (Get-Date) -lt $until)
        if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
        if (Wait-Pinned $appId 45) {
            Write-Output 'Pinned Claude to the taskbar.'
        } else {
            Write-ManualPin 'Windows did not add the pin.'
        }
    } finally {
        'done' | Set-Content -LiteralPath $flag
        $until = (Get-Date).AddSeconds(15)
        while ((Test-Path -LiteralPath "$flag.set") -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 500 }
        Remove-Item -LiteralPath $flag, $layout -ErrorAction SilentlyContinue
        if (-not (Get-ChildItem -LiteralPath $folder -Force)) { Remove-Item -LiteralPath $folder }
    }
}

if (-not $PinOnly) { Install-Plugins }
if (-not $NoPin) { Add-TaskbarPin }
Write-Output 'Done. Fully quit Claude (tray icon, Quit) and open it from the taskbar. Auto Effort works in Code sessions, not the Chat tab.'
