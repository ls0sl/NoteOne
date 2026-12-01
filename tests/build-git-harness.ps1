param([string]$Target)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$desktop = Join-Path $root 'work\desktop'
$output = Join-Path $root 'outputs'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$sources = @((Join-Path $PSScriptRoot 'GitSyncHarness.cs'), (Join-Path $desktop 'SshAskPass.cs'))
$sources += Get-ChildItem -LiteralPath $desktop -Filter 'Git*.cs' -File | Select-Object -ExpandProperty FullName
if (!$Target) { $Target = Join-Path $output 'GitSyncHarness.exe' }
& $compiler /nologo /target:exe /platform:x64 /codepage:65001 /reference:System.Web.Extensions.dll /reference:System.Security.dll "/out:$target" @sources
if ($LASTEXITCODE) { throw 'Git integration harness compilation failed.' }
