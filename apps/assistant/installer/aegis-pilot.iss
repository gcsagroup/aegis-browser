; Per-user internal trial installer. Source is a fully verified, self-contained
; payload, never the development tree or a user's Profile.
#ifndef PayloadDir
  #error PayloadDir must name the verified payload directory
#endif
#ifndef InstallerOutputDir
  #error InstallerOutputDir must be supplied
#endif
#ifndef PilotVersion
  #error PilotVersion must be supplied
#endif
#ifndef InstallerBaseName
  #error InstallerBaseName must be supplied
#endif
#if !FileExists(PayloadDir + '\tools\node\msvcp140.dll') || !FileExists(PayloadDir + '\tools\node\vcruntime140.dll') || !FileExists(PayloadDir + '\tools\node\vcruntime140_1.dll')
  #error Payload must include the verified private VC runtime; run prepare-vision-crt.ps1 before freezing it
#endif

[Setup]
AppId={{6DCB08D3-7FF5-4EB6-952D-A813627B24B1}
AppName=GCSA Aegis 内网试用
AppVersion={#PilotVersion}
AppVerName=GCSA Aegis 内网试用 {#PilotVersion}
AppPublisher=GCSA
DefaultDirName={localappdata}\Programs\GCSA Aegis Internal
DefaultGroupName=GCSA Aegis 内网试用
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableProgramGroupPage=yes
DisableWelcomePage=no
WizardStyle=modern
SetupIconFile=..\..\browser\overlay\chrome\app\theme\gcsa_aegis\win\chromium.ico
UninstallDisplayIcon={app}\browser\chrome.exe
OutputDir={#InstallerOutputDir}
OutputBaseFilename={#InstallerBaseName}
Compression=lzma2/normal
SolidCompression=yes
LZMANumBlockThreads=2
CloseApplications=yes
RestartApplications=no
AlwaysRestart=no
RestartIfNeededByRun=no
SetupLogging=yes

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[LangOptions]
; Avoid relying on Segoe UI's GDI font linking in clean Windows environments.
; https://jrsoftware.org/inno-setup/documentation/topic_langoptionssection.htm
chinesesimplified.DialogFontName=Microsoft YaHei UI
chinesesimplified.WelcomeFontName=Microsoft YaHei UI

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\GCSA Aegis 内网试用"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\Start-Aegis.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\browser\chrome.exe"; AppUserModelID: "GCSA.Aegis.InternalPilot"
Name: "{userdesktop}\GCSA Aegis 内网试用"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\Start-Aegis.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\browser\chrome.exe"; AppUserModelID: "GCSA.Aegis.InternalPilot"; Tasks: desktopicon

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\Start-Aegis.ps1"""; WorkingDir: "{app}"; Description: "启动 GCSA Aegis 内网试用"; Flags: nowait postinstall skipifsilent runhidden

; Inno's installed-file log owns uninstall. No recursive cleanup and no Profile
; deletion: model credentials and conversations live outside {app}.
