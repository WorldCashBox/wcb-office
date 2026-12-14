# Build WCB-Desktop-Agent.exe and Inno Setup installer (Windows only).
$ErrorActionPreference = "Stop"
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Dir

python -m pip install --upgrade pip
python -m pip install -r requirements.txt -r requirements-build.txt
python -m PyInstaller wcb-desktop-agent.spec --noconfirm --clean

if (-not (Test-Path "dist\WCB-Desktop-Agent.exe")) {
  Write-Error "PyInstaller did not produce dist\WCB-Desktop-Agent.exe"
}

$Iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (-not (Test-Path $Iscc)) {
  Write-Error "Inno Setup 6 not found at $Iscc (install via: choco install innosetup)"
}
& $Iscc "installer.iss"

if (-not (Test-Path "dist\WCB-Desktop-Agent-Setup.exe")) {
  Write-Error "Inno Setup did not produce dist\WCB-Desktop-Agent-Setup.exe"
}
Write-Host "OK: dist\WCB-Desktop-Agent-Setup.exe"