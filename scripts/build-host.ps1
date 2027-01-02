param([switch]$Probe,[ValidateSet('x64','arm64')][string]$Arch='x64')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$dest=if($Arch -eq 'x64'){Join-Path $root 'dist'}else{Join-Path $root ".tmp\native\$Arch"}
$tmp=if($Arch -eq 'x64'){Join-Path $root '.tmp'}else{Join-Path $root ".tmp\obj\$Arch"}
New-Item -Path $dest,$tmp -ItemType Directory -Force | Out-Null
$env:TEMP=$tmp
$env:TMP=$tmp
if ($Arch -eq 'arm64') {
  if(-not $env:LLVM_MINGW){throw 'Set LLVM_MINGW to the extracted LLVM-MinGW UCRT toolchain.'}
  $clang=Join-Path $env:LLVM_MINGW 'bin\aarch64-w64-mingw32-clang++.exe'
  foreach($name in 'ShiroCueJob','ShiroCueConsole'){
    & $clang -std=c++17 -O2 -DUNICODE -D_UNICODE -municode -static -fstack-protector-strong '-Wl,--no-insert-timestamp,--nxcompat,--dynamicbase,--high-entropy-va' -o "$dest\$name.exe" "$root\native\$name.cpp"
    if($LASTEXITCODE -ne 0){throw "$name ARM64 compilation failed"}
  }
  exit 0
}
$msvc=$env:SHIRO_MSVC_PATH
if(-not $msvc){
  $vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
  $vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  if(-not $vs){throw 'Install MSVC Build Tools for x64 or set SHIRO_MSVC_PATH.'}
  $msvc=(Get-ChildItem (Join-Path $vs 'VC\Tools\MSVC') -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName
}
$kits=(Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
$sdk=(Get-ChildItem (Join-Path $kits 'Include') -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'um\Windows.h') } | Sort-Object Name -Descending | Select-Object -First 1).Name
if(-not $sdk){throw 'Install Windows 10 or 11 SDK.'}
$env:INCLUDE="$msvc\include;$kits\Include\$sdk\ucrt;$kits\Include\$sdk\shared;$kits\Include\$sdk\um"
$env:LIB="$msvc\lib\$Arch;$kits\Lib\$sdk\um\$Arch;$kits\Lib\$sdk\ucrt\$Arch"
$tools=Join-Path $msvc "bin\Hostx64\$Arch"
$env:PATH="$tools;$env:PATH"
& "$tools\cl.exe" /nologo /W4 /O2 /utf-8 /EHsc /MT /std:c++17 /guard:cf /DUNICODE /D_UNICODE /GS "/Fo:$tmp\ShiroCueJob.obj" "/Fe:$dest\ShiroCueJob.exe" "$root\native\ShiroCueJob.cpp" /link /DYNAMICBASE /NXCOMPAT /guard:cf /INCREMENTAL:NO /Brepro
if($LASTEXITCODE -ne 0){throw 'ShiroCueJob build failed.'}
& "$tools\cl.exe" /nologo /W4 /O2 /utf-8 /EHsc /MT /std:c++17 /guard:cf /DUNICODE /D_UNICODE /GS "/Fo:$tmp\ShiroCueConsole.obj" "/Fe:$dest\ShiroCueConsole.exe" "$root\native\ShiroCueConsole.cpp" /link /DYNAMICBASE /NXCOMPAT /guard:cf /INCREMENTAL:NO /Brepro
if($LASTEXITCODE -ne 0){throw 'ShiroCueConsole build failed.'}
if($Probe) {
 & "$tools\cl.exe" /nologo /W4 /O2 /utf-8 /EHsc /MT /std:c++17 /guard:cf /DUNICODE /D_UNICODE /DFLOW_PROBE /GS "/Fo:$tmp\TestConsole.obj" "/Fe:$tmp\TestConsole.exe" "$root\native\ShiroCueConsole.cpp" /link /DYNAMICBASE /NXCOMPAT /guard:cf /INCREMENTAL:NO /Brepro
 if($LASTEXITCODE -ne 0){throw 'TestConsole build failed.'}
}

