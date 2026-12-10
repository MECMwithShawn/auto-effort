param([switch]$PinToTaskbar = $true)
# Install for this user without changing the Store package or global CLI settings.
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:LOCALAPPDATA 'Programs\Codex Adaptive Effort'
$windows = Join-Path $base 'windows'
$shell = New-Object -ComObject WScript.Shell
$package = Get-AppxPackage -Name OpenAI.Codex
# Use the Store package's taskbar-sized artwork at each display scale.
$icon = Join-Path $base 'Codex-taskbar.ico'
$images = @(foreach ($size in 16,20,24,32,48,256) {
    $asset = Join-Path $package.InstallLocation "assets\Square44x44Logo.targetsize-${size}_altform-lightunplated.png"
    if (Test-Path $asset) { [pscustomobject]@{ Size=$size; Bytes=[IO.File]::ReadAllBytes($asset) } }
})
if ($images.Count) {
    $writer = [IO.BinaryWriter]::new([IO.File]::Create($icon))
    try {
        $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$images.Count)
        $offset = 6 + 16 * $images.Count
        foreach ($img in $images) {
            $edge = [byte]($img.Size % 256)
            $writer.Write($edge); $writer.Write($edge); $writer.Write([uint16]0)
            $writer.Write([uint16]1); $writer.Write([uint16]32)
            $writer.Write([uint32]$img.Bytes.Length); $writer.Write([uint32]$offset)
            $offset += $img.Bytes.Length
        }
        foreach ($img in $images) { $writer.Write([byte[]]$img.Bytes) }
    } finally { $writer.Dispose() }
} else { $icon = Join-Path $package.InstallLocation 'app\ChatGPT.exe' }
$appId = $package.PackageFamilyName + '!App'
if (-not ('CodexTaskbarIdentity' -as [type])) { Add-Type -Path (Join-Path $PSScriptRoot 'taskbar-identity.cs') }
function Add-Launcher($folder, $name, $options, $description) {
    $file = Join-Path ([Environment]::GetFolderPath($folder)) ($name + '.lnk')
    $link = $shell.CreateShortcut($file)
    $link.TargetPath = Join-Path $windows 'shortcut.exe'
    $link.Arguments = $options.Trim()
    $link.WorkingDirectory = $base
    $link.IconLocation = $icon + ',0'
    $link.Description = $description
    $link.Save()
    if (!$options) { [CodexTaskbarIdentity]::Set($file, $appId) }
    Write-Output "Installed $file"
}
$folders = if ($PinToTaskbar) { 'Programs' } else { 'DesktopDirectory','Programs' }
foreach ($folder in $folders) {
    Add-Launcher $folder 'Codex Adaptive Effort' '' 'Choose effort per prompt in local Windows Work chats'
}
Add-Launcher 'Programs' 'Codex Adaptive Effort Status' ' -Status' 'See the latest accepted effort for recent chats'

# Update familiar desktop and Start menu entry points for this user.
foreach ($folder in $folders) {
    Add-Launcher $folder 'Codex' '' 'Open Codex Desktop with per-prompt adaptive effort'
    foreach ($alias in 'ChatGPT','Codex Auto Effort') {
        $path = Join-Path ([Environment]::GetFolderPath($folder)) ($alias + '.lnk')
        if (!(Test-Path -LiteralPath $path)) { continue }
        $old = $shell.CreateShortcut($path)
        if (($old.TargetPath -match '[\\]powershell\.exe$' -and $old.Arguments.Contains((Join-Path $windows 'launch.ps1'))) -or
            $old.TargetPath -eq (Join-Path $package.InstallLocation 'app\ChatGPT.exe') -or
            ($alias -eq 'Codex Auto Effort' -and [IO.Path]::GetFileName($old.TargetPath) -eq 'CodexAuto.exe')) {
            Add-Launcher $folder $alias '' 'Open Codex Desktop with per-prompt adaptive effort'
        }
    }
}
$programs = [Environment]::GetFolderPath('Programs')
if ($PinToTaskbar) {
$k='HKCU:\Software\Policies\Microsoft\Windows\Explorer'

$f="$env:LOCALAPPDATA\Programs\Codex Adaptive Effort\taskbar.xml"
$existing = Get-ItemProperty $k -ErrorAction SilentlyContinue
$machine = Get-ItemProperty 'HKLM:\Software\Policies\Microsoft\Windows\Explorer' -ErrorAction SilentlyContinue
if ($machine.StartLayoutFile -or ($existing.StartLayoutFile -and $existing.StartLayoutFile -ne $f) -or ($existing.LockedStartLayout -and !$existing.StartLayoutFile)) {
    throw 'An existing Start layout policy must be managed separately.'
}
@'
<LayoutModificationTemplate xmlns="http://schemas.microsoft.com/Start/2014/LayoutModification" xmlns:defaultlayout="http://schemas.microsoft.com/Start/2014/FullDefaultLayout" xmlns:taskbar="http://schemas.microsoft.com/Start/2014/TaskbarLayout" Version="1"><CustomTaskbarLayoutCollection><defaultlayout:TaskbarLayout><taskbar:TaskbarPinList><taskbar:DesktopApp DesktopApplicationLinkPath="%APPDATA%\Microsoft\Windows\Start Menu\Programs\Codex.lnk"/></taskbar:TaskbarPinList></defaultlayout:TaskbarLayout></CustomTaskbarLayoutCollection></LayoutModificationTemplate>
'@ | Set-Content $f -Encoding UTF8
if (!(Test-Path $k)) { New-Item $k -Force | Out-Null }
New-ItemProperty $k StartLayoutFile -Value $f -PropertyType String -Force | Out-Null
New-ItemProperty $k LockedStartLayout -Value 1 -PropertyType DWord -Force | Out-Null
# Remove only our own desktop links once Explorer has materialized the pin.
$pinned = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\Codex.lnk'
$target = Join-Path $windows 'shortcut.exe'
# Explorer can retain our pin after its shortcut file has been removed.
# Restore that file without modifying the user's taskbar order or other pins.
if (!(Test-Path -LiteralPath $pinned)) {
    $favorites = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband' -Name Favorites -ErrorAction SilentlyContinue).Favorites
    if ($favorites -and $favorites.Length -gt 1) {
        foreach ($offset in 0,1) {
            $entries = [Text.Encoding]::Unicode.GetString($favorites, $offset, $favorites.Length - $offset)
            if ($entries.Contains("Codex.lnk`0") -and $entries.Contains($target)) {
                Copy-Item -LiteralPath (Join-Path $programs 'Codex.lnk') -Destination $pinned
                break
            }
        }
    }
}
if ((Test-Path $pinned) -and $shell.CreateShortcut($pinned).TargetPath -eq $target) {
    Copy-Item -LiteralPath (Join-Path $programs 'Codex.lnk') -Destination $pinned -Force
    foreach ($name in 'Codex','Codex Adaptive Effort','Codex Auto Effort') {
        $desktopLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) ($name + '.lnk')
        if ((Test-Path $desktopLink) -and $shell.CreateShortcut($desktopLink).TargetPath -eq $target) {
            Remove-Item -LiteralPath $desktopLink
        }
    }
}
Write-Output 'Codex taskbar policy configured. Sign out and back in to apply.'
return
}
$explorer = New-Object -ComObject Shell.Application
$item = $explorer.Namespace($programs).ParseName('Codex.lnk')
$verbs = @($item.Verbs() | ForEach-Object { $_.Name.Replace('&','') })
if ($verbs -contains 'Pin to taskbar') {
    ($item.Verbs() | Where-Object { $_.Name.Replace('&','') -eq 'Pin to taskbar' } | Select-Object -First 1).DoIt()
    Write-Output 'Requested a taskbar pin for Codex.'
} elseif ($verbs -notcontains 'Unpin from taskbar') {
    Write-Output 'Windows did not expose automatic pinning. Right-click the Codex desktop shortcut, choose Show more options if needed, then Pin to taskbar.'
}
