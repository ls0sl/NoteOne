param([string]$OutputDirectory = (Join-Path $PSScriptRoot '..\..\outputs'))
$ErrorActionPreference = 'Stop'
$buildRoot = $PSScriptRoot
$sdk = Join-Path (Split-Path $buildRoot) 'webview2'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$destinationFolder = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $destinationFolder -Force | Out-Null
$destination = Join-Path $destinationFolder 'NoteOne-1.6.0-preview.1-windows-x86_64.exe'
$sources = @('Program.cs', 'AiChat.cs', 'DayOnePackage.cs', 'WebPreview.cs', 'SshAskPass.cs', 'DocumentPdf.cs', 'NotebookFolderExport.cs') |
    ForEach-Object { Join-Path $buildRoot $_ }
$sources += Get-ChildItem -LiteralPath $buildRoot -Filter 'Git*.cs' -File | Sort-Object Name | Select-Object -ExpandProperty FullName
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$destination" "/win32icon:$buildRoot\shiguang.ico" "/win32manifest:$buildRoot\app.manifest" "/resource:$buildRoot\payload.zip,payload.zip" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/reference:$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll" "/reference:$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll" @sources
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
Get-Item -LiteralPath $destination | Select-Object FullName,Length
