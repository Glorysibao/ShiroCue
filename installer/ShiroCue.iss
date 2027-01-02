#ifndef Arch
  #define Arch "x64"
#endif
#define ReleaseVersion GetVersionNumbersString(SourcePath + "..\release\ShiroCue\ShiroCue.exe")
#if Arch=="x64"
  #define Payload "..\release\ShiroCue"
#elif Arch=="arm64"
  #define Payload "..\release\arm64\ShiroCue"
#else
  #error Unsupported architecture
#endif
#define AppVer "1.2.6"
[Setup]
AppId={{B93E4F3F-4CC8-47D9-845D-EC082CED1E64}
AppName={cm:Brand}
AppVersion={#AppVer}
AppPublisher=Glorysibao
AppCopyright=Copyright 2026 Glorysibao
VersionInfoCompany=Glorysibao
VersionInfoProductName=ShiroCue
VersionInfoVersion={#AppVer}.0
VersionInfoDescription=ShiroCue {#Arch} Setup
DefaultDirName={localappdata}\Programs\ShiroCue
DefaultGroupName=ShiroCue
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=no
AllowNoIcons=yes
UsePreviousLanguage=no
UsePreviousAppDir=yes
ShowLanguageDialog=yes
WizardStyle=modern
SetupIconFile=..\dist\icon.ico
UninstallDisplayIcon={app}\ShiroCue.exe
UninstallDisplayName={cm:Brand} {#AppVer} ({#Arch})
CloseApplications=no
RestartApplications=no
MinVersion=10.0
#if Arch=="x64"
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#else
; Inno's standard loader also runs on Windows 10 on Arm. All payload binaries are ARM64.
ArchitecturesAllowed=arm64
ArchitecturesInstallIn64BitMode=arm64
#endif
OutputDir=..\release\Setup
OutputBaseFilename=ShiroCue-{#AppVer}-Setup-{#Arch}
Compression=lzma2/max
SolidCompression=yes
LZMANumBlockThreads=3
Uninstallable=not IsExtractOnly
CreateUninstallRegKey=not IsExtractOnly

[Languages]
Name: "zhCN"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"; LicenseFile: "{#Payload}\agreements\Agreement.zh-CN.txt"
Name: "en"; MessagesFile: "compiler:Default.isl"; LicenseFile: "{#Payload}\agreements\Agreement.en.txt"

[CustomMessages]
zhCN.Brand=白铃 ShiroCue
en.Brand=ShiroCue
zhCN.WrongFolder=所选目录中已有便携版数据。请另选安装目录。
en.WrongFolder=This folder contains portable data. Choose another installation folder.
zhCN.UpgradeFound=检测到已安装的白铃 ShiroCue %1。升级将保留用户数据。
en.UpgradeFound=ShiroCue %1 was detected. Your user data will be kept.
zhCN.NewerFound=此目录已安装更新的白铃 ShiroCue %1。请使用同版或更新的安装包。
en.NewerFound=This folder already contains a newer version of ShiroCue (%1). Use the same or a newer installer.
zhCN.RunningAsk=白铃仍在运行。是否先退出白铃，再继续安装？
en.RunningAsk=ShiroCue is still running. Exit it before continuing installation?
zhCN.RunningRetry=请从系统托盘退出白铃。确认退出后重试。
en.RunningRetry=Exit ShiroCue from the system tray, then retry.
zhCN.RunningBlocked=白铃仍在运行。请从系统托盘退出后重新安装。
en.RunningBlocked=ShiroCue is still running. Exit it from the system tray before installing.
zhCN.RunningUnknown=无法确认白铃是否已退出。请关闭白铃后重试安装。
en.RunningUnknown=Setup could not verify that ShiroCue has exited. Close ShiroCue and try again.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Excludes: "FlowData,*.sqlite*,*.log,*.dmp,installation.lang"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "installed.zh-CN"; DestDir: "{app}\resources"; DestName: "installation.lang"; Languages: zhCN; Flags: ignoreversion
Source: "installed.en"; DestDir: "{app}\resources"; DestName: "installation.lang"; Languages: en; Flags: ignoreversion

[Icons]
Name: "{userprograms}\{cm:Brand}"; Filename: "{app}\ShiroCue.exe"; WorkingDir: "{app}"; AppUserModelID: "ShiroCue.Desktop"; Check: not IsExtractOnly
Name: "{userdesktop}\{cm:Brand}"; Filename: "{app}\ShiroCue.exe"; WorkingDir: "{app}"; AppUserModelID: "ShiroCue.Desktop"; Tasks: desktopicon; Check: not IsExtractOnly

[Code]
function IsExtractOnly: Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:EXTRACTONLY|0}') = '1');
end;

function InstalledVersion(var Version: Int64): Boolean;
begin
  Result := GetPackedVersion(AddBackslash(WizardDirValue) + 'ShiroCue.exe', Version);
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  Existing: Int64;
begin
  Result := MemoDirInfo + NewLine + MemoGroupInfo + NewLine + MemoTasksInfo;
  if InstalledVersion(Existing) then
    Result := FmtMessage(CustomMessage('UpgradeFound'), [VersionToStr(Existing)]) + NewLine + NewLine + Result;
end;

function InstanceStatus: Integer;
var
  Locator, Service, Processes, Process, Exe: Variant;
  Target: String;
  I: Integer;
begin
  Result := 0;
  Target := AddBackslash(WizardDirValue) + 'ShiroCue.exe';
  if not FileExists(Target) then exit;
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\cimv2');
    Processes := Service.ExecQuery('SELECT ExecutablePath FROM Win32_Process WHERE Name = ''ShiroCue.exe''');
    for I := 0 to Processes.Count - 1 do begin
      Process := Processes.ItemIndex(I);
      Exe := Process.ExecutablePath;
      if VarIsNull(Exe) then Result := -1
      else if CompareText(Exe, Target) = 0 then begin
        Result := 1;
        exit;
      end;
    end;
  except
    Result := -1;
  end;
end;

function WaitForInstanceExit(Existing: Int64): String;
var
  State, Code, I: Integer;
  SupportsExitRequest: Int64;
begin
  Result := '';
  State := InstanceStatus;
  if State = 0 then exit;
  if State < 0 then begin Result := CustomMessage('RunningUnknown'); exit; end;
  Log('Detected running ShiroCue in the selected installation directory.');
  Result := CustomMessage('RunningBlocked');
  if WizardSilent then exit;
  if MsgBox(CustomMessage('RunningAsk'), mbConfirmation, MB_YESNO) <> IDYES then exit;
  SupportsExitRequest := PackVersionComponents(1, 2, 5, 0);
  if ComparePackedVersion(Existing, SupportsExitRequest) >= 0 then begin
    if Exec(AddBackslash(WizardDirValue) + 'ShiroCue.exe', '--exit-for-update', WizardDirValue,
      SW_HIDE, ewNoWait, Code) then
      for I := 1 to 20 do begin
        Sleep(250);
        if InstanceStatus = 0 then begin Result := ''; exit; end;
      end;
  end;
  while InstanceStatus = 1 do
    if MsgBox(CustomMessage('RunningRetry'), mbInformation, MB_RETRYCANCEL) <> IDRETRY then exit;
  if InstanceStatus = 0 then Result := ''
  else Result := CustomMessage('RunningUnknown');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Existing, Incoming: Int64;
begin
  Result := '';
  if DirExists(ExpandConstant('{app}\FlowData')) then begin
    Result := CustomMessage('WrongFolder');
    exit;
  end;
  if InstalledVersion(Existing) then begin
    Log(FmtMessage(CustomMessage('UpgradeFound'), [VersionToStr(Existing)]));
    if StrToVersion('{#AppVer}.0', Incoming) and (ComparePackedVersion(Existing, Incoming) > 0) then
      Result := FmtMessage(CustomMessage('NewerFound'), [VersionToStr(Existing)])
    else Result := WaitForInstanceExit(Existing);
  end;
end;

