param(
    [string]$SdkRoot = (Join-Path $PSScriptRoot '..\android-sdk'),
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\..\outputs'),
    [switch]$DeviceTest
)
$ErrorActionPreference = 'Stop'
$sdk = (Resolve-Path -LiteralPath $SdkRoot).Path
$platforms = Join-Path $sdk 'platforms'
if (!(Test-Path -LiteralPath $platforms)) { $platforms = Join-Path $sdk 'platform' }
$androidJar = Get-ChildItem -LiteralPath $platforms -Filter android.jar -File -Recurse |
    Select-Object -First 1 -ExpandProperty FullName
$tools = Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Filter aapt2.exe -File -Recurse |
    Select-Object -First 1 -ExpandProperty DirectoryName
if (!$androidJar -or !$tools) { throw 'Android SDK platform and build tools are required.' }
$jdk = Split-Path (Get-Command keytool.exe).Source
$work = Join-Path $PSScriptRoot ('build\' + [Guid]::NewGuid().ToString('N'))
$assets = Join-Path $work 'assets\journal'
$classes = Join-Path $work 'classes'
$dex = Join-Path $work 'dex'
foreach ($path in $assets,$classes,$dex,$OutputDirectory) { New-Item -ItemType Directory -Path $path -Force | Out-Null }

function Step($command, [string[]]$arguments) {
    & $command @arguments
    if ($LASTEXITCODE -ne 0) { throw "Build command failed: $command" }
}
Step python @((Join-Path $PSScriptRoot '..\desktop\prepare.py'), '--web-assets', $assets)
foreach ($item in 'mobile-bridge.js','mobile-ui.js','mobile-pdf.js','mobile.css') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $item) -Destination (Join-Path $assets $item)
}
$vendor = Join-Path $PSScriptRoot 'vendor'
Copy-Item -Path (Join-Path $vendor 'web\*') -Destination $assets
Copy-Item -LiteralPath (Join-Path $vendor 'licenses') -Destination (Join-Path $work 'assets\journal-licenses') -Recurse
$index = Join-Path $assets 'index.html'
$html = [IO.File]::ReadAllText($index)
$html = $html.Replace('<body>', '<body class="android-shell">')
$html = $html.Replace('</head>', '<link rel="stylesheet" href="mobile.css"></head>')
$html = $html.Replace('<script src="app.js"></script>', '<script src="mobile-bridge.js"></script><script src="app.js"></script>')
$html = $html.Replace('</body>', '<script src="mobile-pdf.js"></script><script src="mobile-ui.js"></script></body>')
if (!$html.Contains('mobile-bridge.js')) { throw 'Cannot attach Android WebView bridge to the shared page.' }
[IO.File]::WriteAllText($index, $html)

$manifest = Join-Path $PSScriptRoot 'AndroidManifest.xml'
if ($DeviceTest) {
    $debugManifest = [IO.File]::ReadAllText($manifest).Replace('<application ', '<application android:debuggable="true" ')
    $manifest = Join-Path $work 'AndroidManifest.xml'
    [IO.File]::WriteAllText($manifest, $debugManifest)
}
$resources = Join-Path $work 'resources.zip'
$baseApk = Join-Path $work 'resources.apk'
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
Step (Join-Path $tools 'aapt2.exe') @('compile','--dir',(Join-Path $PSScriptRoot 'res'),'-o',$resources)
Step (Join-Path $tools 'aapt2.exe') @('link','-I',$androidJar,'--manifest',$manifest,'-A',(Join-Path $work 'assets'),'-o',$baseApk,$resources)
$sources = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'java') -Filter '*.java' -File -Recurse |
    Select-Object -ExpandProperty FullName)
$dependencies = @('jgit.jar','jgit-ssh.jar','jsch.jar','javaewah.jar','slf4j.jar','bcprov.jar') | ForEach-Object {
    Join-Path $vendor $_
}
$normalized = Join-Path $work 'java-deps'
Step python (@((Join-Path $PSScriptRoot 'package_apk.py'), '--java-deps', $normalized) + $dependencies)
$runtimeJars = @($dependencies | ForEach-Object { Join-Path $normalized (Split-Path $_ -Leaf) })
$classpath = (@($androidJar) + $runtimeJars) -join [IO.Path]::PathSeparator
Step (Join-Path $jdk 'javac.exe') (@('--release','8','-encoding','UTF-8','-classpath',$classpath,'-d',$classes) + $sources)
$classFiles = @(Get-ChildItem -LiteralPath $classes -Filter '*.class' -Recurse -File | Select-Object -ExpandProperty FullName)
$java = Join-Path $jdk 'java.exe'
$d8Jar = Join-Path $tools 'lib\d8.jar'
$signerJar = Join-Path $tools 'lib\apksigner.jar'
Step $java (@('-Xmx2048m','-cp',$d8Jar,'com.android.tools.r8.D8','--lib',$androidJar,'--min-api','26','--output',$dex) + $classFiles + $runtimeJars)
Step python (@((Join-Path $PSScriptRoot 'package_apk.py'), $baseApk, $unsigned, $dex) + $runtimeJars)
Step (Join-Path $tools 'zipalign.exe') @('-f','4',$unsigned,$aligned)

$signing = Join-Path $PSScriptRoot '.signing'
New-Item -ItemType Directory -Path $signing -Force | Out-Null
$keyStore = Join-Path $signing 'preview.p12'
$passFile = Join-Path $signing 'preview-password.txt'
if (!(Test-Path -LiteralPath $passFile)) {
    [IO.File]::WriteAllText($passFile, [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N'))
}
$env:SHIGUANG_ANDROID_KEY_PASS = [IO.File]::ReadAllText($passFile)
try {
    if (!(Test-Path -LiteralPath $keyStore)) {
        Step (Join-Path $jdk 'keytool.exe') @('-genkeypair','-keystore',$keyStore,'-storetype','PKCS12',
            '-storepass:env','SHIGUANG_ANDROID_KEY_PASS','-alias','shiguang-preview','-keyalg','RSA','-keysize','2048',
            '-validity','10000','-dname','CN=Shiguang Android Preview')
    }
    $fileName = if ($DeviceTest) { 'noteone-device-test.apk' } else { 'NoteOne-1.5.0-android.apk' }
    $output = Join-Path ([IO.Path]::GetFullPath($OutputDirectory)) $fileName
    Step $java @('-jar',$signerJar,'sign','--ks',$keyStore,'--ks-key-alias','shiguang-preview',
        '--ks-pass','env:SHIGUANG_ANDROID_KEY_PASS','--out',$output,$aligned)
    Step $java @('-jar',$signerJar,'verify','--verbose',$output)
    Step (Join-Path $tools 'aapt2.exe') @('dump','badging',$output)
    Get-Item -LiteralPath $output | Select-Object FullName,Length
} finally {
    Remove-Item Env:SHIGUANG_ANDROID_KEY_PASS
}
