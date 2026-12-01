param(
    [string]$Baseline = 'outputs\NoteOne-1.5.0-windows-x86_64.exe',
    [string]$Preview = 'outputs\NoteOne-1.6.0-preview.1-windows-x86_64.exe',
    [string]$Report = 'outputs\NoteOne-workspace-measurements.json'
)
$ErrorActionPreference = 'Stop'
$Baseline = (Resolve-Path -LiteralPath $Baseline).Path
$Preview = (Resolve-Path -LiteralPath $Preview).Path
$fixture = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'benchmark-workspace.js') -Raw -Encoding UTF8
$scratch = Join-Path ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\work'))) ('qa-bench-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null

function Measure-Profile([string]$binary, [string]$profile, [string]$label, [int]$count, [int]$pictures, [bool]$populate) {
    $settings = @{ count = $count; withImages = $pictures; populate = $populate } | ConvertTo-Json -Compress
    $script = Join-Path $scratch ($label + '-' + $count + '.js')
    [IO.File]::WriteAllText($script, "window.noteOneBenchmark = $settings;" + [Environment]::NewLine + $fixture, [Text.UTF8Encoding]::new($false))
    $resultPath = Join-Path $profile 'qa-result.json'
    if (Test-Path -LiteralPath $resultPath) { Remove-Item -LiteralPath $resultPath }
    $process = Start-Process -FilePath $binary -ArgumentList '--test-mode','--test-hidden','--data-dir',('"' + $profile + '"'),'--qa-script',('"' + $script + '"') -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit(80000)) { $process.Kill(); throw "Timed out running $label for $count entries" }
    $result = Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
    if (!$result.ok) { throw $result.error }
    $result | Add-Member -NotePropertyName version -NotePropertyValue $label -PassThru
}

$samples = foreach ($pair in @(@(100, 0), @(1000, 20), @(10000, 100))) {
    $count, $pictures = $pair
    $profile = Join-Path $scratch ('profile-' + $count)
    $null = Measure-Profile $Baseline $profile 'create' $count $pictures $true
    Measure-Profile $Baseline $profile 'baseline' $count $pictures $false
    Measure-Profile $Preview $profile 'migration' $count $pictures $false
    Measure-Profile $Preview $profile 'preview' $count $pictures $false
}
$samples | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 -LiteralPath $Report
Write-Output ($samples | Format-Table -AutoSize | Out-String)
