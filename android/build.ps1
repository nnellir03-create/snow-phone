param(
    [string]$Jdk = $env:JAVA_HOME,
    [string]$Platform = "$env:ANDROID_HOME/platforms/android-35",
    [string]$BuildTools = "$env:ANDROID_HOME/build-tools/35.0.0",
    [string]$Output = "$PSScriptRoot/build",
    [string]$SigningDirectory = "$PSScriptRoot/.local-signing"
)
$ErrorActionPreference = 'Stop'
function Invoke-AndroidBuildStep([string]$path) {
    & $path @args
    if ($LASTEXITCODE -ne 0) { throw "Android build failed: $path ($LASTEXITCODE)" }
}
$Jdk=(Resolve-Path -LiteralPath $Jdk).Path
$Platform=(Resolve-Path -LiteralPath $Platform).Path
$BuildTools=(Resolve-Path -LiteralPath $BuildTools).Path
[void](New-Item -Type Directory -Path $Output,$SigningDirectory -Force)
$Output=(Resolve-Path -LiteralPath $Output).Path
$SigningDirectory=(Resolve-Path -LiteralPath $SigningDirectory).Path
$work = "$Output/build-$([Guid]::NewGuid().ToString('N').Substring(0,8))"
[void](New-Item -Type Directory -Path "$work/classes","$work/dex","$work/gen","$work/tests" -Force)
$jar="$Platform/android.jar"
$java="$Jdk/bin/java.exe"
$javac="$Jdk/bin/javac.exe"
Invoke-AndroidBuildStep $javac -encoding UTF-8 --release 8 -d "$work/tests" "$PSScriptRoot/src/app/snowphone/sense/Rules.java" "$PSScriptRoot/tests/app/snowphone/sense/RulesTest.java"
Invoke-AndroidBuildStep $java -cp "$work/tests" app.snowphone.sense.RulesTest
Invoke-AndroidBuildStep "$BuildTools/aapt2.exe" compile --dir "$PSScriptRoot/res" -o "$work/res.zip"
Invoke-AndroidBuildStep "$BuildTools/aapt2.exe" link -I $jar --manifest "$PSScriptRoot/AndroidManifest.xml" --java "$work/gen" --min-sdk-version 29 --target-sdk-version 35 -o "$work/base.apk" "$work/res.zip"
$sources=Get-ChildItem "$PSScriptRoot/src","$work/gen" -Recurse -Filter *.java
Invoke-AndroidBuildStep $javac --release 8 -encoding UTF-8 -cp $jar -d "$work/classes" @($sources.FullName)
Invoke-AndroidBuildStep "$Jdk/bin/jar.exe" cf "$work/classes.jar" -C "$work/classes" .
Invoke-AndroidBuildStep $java -cp "$BuildTools/lib/d8.jar" com.android.tools.r8.D8 --min-api 29 --lib $jar --output "$work/dex" "$work/classes.jar"
Invoke-AndroidBuildStep "$Jdk/bin/jar.exe" uf "$work/base.apk" -C "$work/dex" classes.dex -C "$PSScriptRoot" THIRD_PARTY_NOTICES.txt
Invoke-AndroidBuildStep "$BuildTools/zipalign.exe" -f 4 "$work/base.apk" "$work/aligned.apk"
$key="$SigningDirectory/local.p12"
# Test signatures only. The random test password is stored beside the local key, outside the APK.
$pw="$SigningDirectory/local.password"
if (!(Test-Path -LiteralPath $key)) {
    [IO.File]::WriteAllText($pw, [Guid]::NewGuid().ToString('N'), [Text.UTF8Encoding]::new($false))
    Invoke-AndroidBuildStep "$Jdk/bin/keytool.exe" -genkeypair -keystore $key -storetype PKCS12 '-storepass:file' $pw -alias local -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=Snow Phone Local Build' -noprompt
}
$apk="$Output/SnowSense-debug.apk"
Invoke-AndroidBuildStep $java -jar "$BuildTools/lib/apksigner.jar" sign --ks $key --ks-pass "file:$pw" --out $apk "$work/aligned.apk"
Invoke-AndroidBuildStep $java -jar "$BuildTools/lib/apksigner.jar" verify --verbose $apk
Invoke-AndroidBuildStep "$BuildTools/zipalign.exe" -c 4 $apk
Get-FileHash -LiteralPath $apk -Algorithm SHA256 | Format-List
