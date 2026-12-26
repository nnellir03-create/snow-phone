param(
    [Parameter(Mandatory=$true)][string]$JsonJar,
    [string]$Jdk = $env:JAVA_HOME,
    [string]$Output = "$PSScriptRoot/build"
)
$ErrorActionPreference = 'Stop'
$classes=Join-Path $Output ("tests-"+[guid]::NewGuid().ToString('N').Substring(0,8))
[void](New-Item -ItemType Directory -Path $classes -Force)
$JsonJar=(Resolve-Path -LiteralPath $JsonJar).Path
$src="$PSScriptRoot/src/app/snowphone/sense"
# The connected state must offer browser login without first deleting the saved account.
$activity=Get-Content -LiteralPath "$src/MainActivity.java" -Raw -Encoding UTF8
if ($activity -notmatch '(?m)^\s*addLoginButton\(fit\);\s*if\s*\(drewCloud\)') {
    throw 'Browser login must be available for connected and disconnected Xiaomi accounts'
}
$tests=Get-ChildItem -LiteralPath "$PSScriptRoot/tests/app/snowphone/sense" -Filter '*Test.java'
$files=@('Rules','Api','XiaomiSnapshot','MiCloud','MiHttp','MiRecords') | ForEach-Object { "$src/$_.java" }
& "$Jdk/bin/javac.exe" --release 8 -encoding UTF-8 -cp $JsonJar -d $classes @files @($tests.FullName)
if ($LASTEXITCODE -ne 0) { throw 'JVM test compilation failed' }
foreach ($test in $tests) {
    & "$Jdk/bin/java.exe" -cp "$classes;$JsonJar" "app.snowphone.sense.$($test.BaseName)"
    if ($LASTEXITCODE -ne 0) { throw "$($test.Name) failed" }
}

# Compile the lifecycle tests separately so fake Android and cloud types never enter the app.
$fakeClasses = Join-Path $classes 'lifecycle'
[void](New-Item -ItemType Directory -Path $fakeClasses)
$fakes = Get-ChildItem -LiteralPath "$PSScriptRoot/tests/mi-state" -Filter '*.java'
& "$Jdk/bin/javac.exe" --release 17 -encoding UTF-8 -cp $JsonJar -d $fakeClasses @($fakes.FullName) "$src/MiSync.java"
if ($LASTEXITCODE -ne 0) { throw 'Lifecycle test compilation failed' }
& "$Jdk/bin/java.exe" -ea -cp "$fakeClasses;$JsonJar" app.snowphone.sense.MiSyncTest
if ($LASTEXITCODE -ne 0) { throw 'Lifecycle checks failed' }
