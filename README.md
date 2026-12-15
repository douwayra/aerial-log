# Aerial Log

Aerial Log brings the Hardware Report and FastLog flight-log analyzer into one browser-based workspace. Flight files are processed locally; drone reference profiles are saved in the current browser.

## Deploy on Vercel

Import this repository with the project root set to `./` and the framework preset set to **Other**. The app is static and needs no build command or environment variables. `vercel.json` routes the domain root to the Aerial Log dashboard.

## Included code and licenses

This repository contains the Aerial Log dashboard and the FastLog/Hardware Report components and assets it needs. It excludes the unrelated ArduPilot Web Tools and the local Go launcher.

Some integrated analyzer code and data are derived from ArduPilot WebTools and MaroaDEV/WebTools. Their licenses and attributions are retained in `LICENSE`, the component READMEs, and `THIRD_PARTY_NOTICES.md`; this repository does not claim that upstream code as original Aerial Log work.
