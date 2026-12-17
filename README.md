# Aerial Log

Aerial Log brings the Hardware Report and FastLog flight-log analyzer into one workspace. Flight files are processed locally; drone reference profiles are saved in the current browser. The original `.bin` file is never uploaded or stored. On the hosted website, only the displayed report summary, extracted tables, chart images, and logo are sent to the PDF service. The portable Windows app generates PDFs locally.

## Deploy on Vercel

Import this repository with the project root set to `./` and the framework preset set to **Other**. The frontend needs no build command. Vercel installs the Python dependency from `requirements.txt` and exposes `api/report.py` at `/api/report` for PDF generation. `vercel.json` routes the domain root to the Aerial Log dashboard.

Use `vercel dev` from the project root to test the dashboard and Python function together locally; a static file server alone cannot run the PDF endpoint.

Run the PDF tests from the project root with `python -m unittest discover -s tests -v`.

## Windows portable app

The portable Windows build opens in its own application window with Chromium included; it does not open a browser tab or require WebView2. After extracting `AerialLog-Electron-portable.zip`, double-click `AerialLog.exe`. It needs no internet connection, command prompt, or VS Code to run. The original flight log and PDF reports stay on the computer.

To build the portable app from source on Windows, install Python, Node.js, and npm, then run:

```text
python -m pip install -r requirements-build.txt
build_windows.cmd
```

The app and ZIP archive are written to `dist\AerialLog-win32-x64\` and `dist\AerialLog-Electron-portable.zip`. The local service stores its preferred port and logs under `%LOCALAPPDATA%\Aerial Log`.

## Included code and licenses

This repository contains the Aerial Log dashboard and the FastLog/Hardware Report components and assets it needs. It excludes the unrelated ArduPilot Web Tools and the local Go launcher.

Some integrated analyzer code and data are derived from ArduPilot WebTools and MaroaDEV/WebTools. Their licenses and attributions are retained in `LICENSE`, the component READMEs, and `THIRD_PARTY_NOTICES.md`; this repository does not claim that upstream code as original Aerial Log work.
