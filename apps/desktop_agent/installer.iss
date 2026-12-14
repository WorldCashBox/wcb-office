; WCB Desktop Agent — установка для сотрудников (Windows 10+)
#define MyAppName "WCB Desktop Agent"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "WorldCashbox"
#define MyAppExeName "WCB-Desktop-Agent.exe"

[Setup]
AppId={{A7B3C9D1-4E2F-5A6B-8C9D-0E1F2A3B4C5D}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\WCB\Desktop Agent
DefaultGroupName=WCB
DisableProgramGroupPage=yes
OutputDir=dist
OutputBaseFilename=WCB-Desktop-Agent-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Ярлык на рабочем столе"; GroupDescription: "Дополнительно:"; Flags: unchecked
Name: "autostart"; Description: "Запускать агент при входе в Windows"; GroupDescription: "Дополнительно:"; Flags: checkedonce

[Files]
Source: "dist\WCB-Desktop-Agent.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{userdesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Запустить агент сейчас"; Flags: nowait postinstall skipifsilent

[Code]
procedure CurStepChanged(CurStep: TSetupStep);
var
  TaskName: String;
  ResultCode: Integer;
begin
  if (CurStep = ssPostInstall) and WizardIsTaskSelected('autostart') then
  begin
    TaskName := 'WorldCashboxDesktopAgent';
    Exec('schtasks.exe', '/Delete /TN "' + TaskName + '" /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Exec('schtasks.exe',
      '/Create /TN "' + TaskName + '" /TR "\"' + ExpandConstant('{app}\{#MyAppExeName}') + '\"" /SC ONLOGON /RL LIMITED /F',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;