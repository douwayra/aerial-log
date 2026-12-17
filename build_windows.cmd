@echo off
setlocal

set "ROOT=%~dp0"
set "PYTHON=%ROOT%.venv\Scripts\python.exe"
if not exist "%PYTHON%" set "PYTHON=python"

pushd "%ROOT%"

call npm --prefix "%ROOT%FastLog\v2" run build
if errorlevel 1 (
  popd
  exit /b 1
)

"%PYTHON%" -m PyInstaller ^
  --noconfirm ^
  --clean ^
  --onefile ^
  --windowed ^
  --name AerialLogBackend ^
  --distpath "%ROOT%dist\AerialLog-backend" ^
  --workpath "%ROOT%build\pyinstaller" ^
  --specpath "%ROOT%build\pyinstaller" ^
  --collect-all reportlab ^
  --collect-all PIL ^
  --add-data "%ROOT%AeralPilot;AeralPilot" ^
  --add-data "%ROOT%FastLog;FastLog" ^
  --add-data "%ROOT%HardwareReport;HardwareReport" ^
  --add-data "%ROOT%Libraries;Libraries" ^
  --add-data "%ROOT%LICENSES;LICENSES" ^
  --add-data "%ROOT%compliance;compliance" ^
  --add-data "%ROOT%images;images" ^
  --add-data "%ROOT%manifest.webmanifest;." ^
  --add-data "%ROOT%sw.js;." ^
  --add-data "%ROOT%modules\JsDataflashParser;modules\JsDataflashParser" ^
  --add-data "%ROOT%modules\plotly.js\dist;modules\plotly.js\dist" ^
  --add-data "%ROOT%modules\build\floating-ui\dist;modules\build\floating-ui\dist" ^
  --add-data "%ROOT%modules\build\tippyjs\dist;modules\build\tippyjs\dist" ^
  desktop_app.py

if errorlevel 1 (
  popd
  exit /b 1
)

call npm --prefix "%ROOT%desktop" install
if errorlevel 1 (
  popd
  exit /b 1
)

call npm --prefix "%ROOT%desktop" run package:windows
if errorlevel 1 (
  popd
  exit /b 1
)

set "APP_DIR=%ROOT%dist\AerialLog-win32-x64"
copy /Y "%ROOT%README.md" "%APP_DIR%\" >nul
if errorlevel 1 goto copy_failed
copy /Y "%ROOT%LICENSE" "%APP_DIR%\" >nul
if errorlevel 1 goto copy_failed
copy /Y "%ROOT%THIRD_PARTY_NOTICES.md" "%APP_DIR%\" >nul
if errorlevel 1 goto copy_failed
copy /Y "%ROOT%Guide_utilisation_FastLog_v2.pdf" "%APP_DIR%\" >nul
if errorlevel 1 goto copy_failed

powershell -NoProfile -Command "Compress-Archive -Path '%APP_DIR%\*' -DestinationPath '%ROOT%dist\AerialLog-Electron-portable.zip' -CompressionLevel Optimal -Force"
if errorlevel 1 (
  popd
  exit /b 1
)

echo Application prete : %APP_DIR%\AerialLog.exe
echo Archive portable : %ROOT%dist\AerialLog-Electron-portable.zip
popd
exit /b 0

:copy_failed
echo Impossible de copier les documents de licence dans le dossier portable.
popd
exit /b 1
