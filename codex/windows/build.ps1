param([Parameter(Mandatory)] [string] $OutputDirectory)

$ErrorActionPreference = 'Stop'
$compiler = @('Framework64', 'Framework') |
    ForEach-Object { Join-Path $env:WINDIR "Microsoft.NET\$_\v4.0.30319\csc.exe" } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $compiler) { throw 'The .NET Framework 4 C# compiler is required to build the Windows launcher.' }

$directory = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)).FullName
$output = Join-Path $directory 'shim.exe'
& $compiler /nologo /optimize+ /target:exe /platform:anycpu "/out:$output" (Join-Path $PSScriptRoot 'shim.cs')
if ($LASTEXITCODE -ne 0) { throw "Could not build $output" }

$output = Join-Path $directory 'shortcut.exe'
& $compiler /nologo /optimize+ /target:winexe /platform:anycpu /reference:System.Windows.Forms.dll "/out:$output" (Join-Path $PSScriptRoot 'shortcut.cs')
if ($LASTEXITCODE -ne 0) { throw "Could not build $output" }
