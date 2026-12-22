# Live Studio

Live streaming and recording software for Windows: up to 4K, with several destinations at once.

This is a **test version**. Please try it before using it for a real show.

## Install

1. Download `LiveStudio-1.0.0-test.zip` from **Releases** (not the green "Code" button).
2. Right-click the zip, choose **Extract All**, and pick a normal folder such as Documents. Do not use Program Files.
3. Open `LiveStudio.exe`.

Windows may say "Windows protected your PC", because this test version is not signed. Only continue if you got the file from this page: click **More info**, then **Run anyway**. If Windows asks about network access, allow private networks for NDI and the phone remote.

## What you need

- Windows 10 or 11, 64-bit.
- For 4K, a recent graphics card with HEVC or AV1 encoding. It has only been tested on an NVIDIA RTX 5070 Ti so far.
- For NDI input, the free NDI Tools from ndi.video, or vMix. Everything else works without it.

## What to try

- Add a camera, video, screen, web page or NDI source, then **Take live**.
- Lower thirds, tickers, scoreboards, overlays and transitions.
- **Settings** on an input: green screen, colour grading with LUTs, and up to 15 layers.
- **Sound on / Sound off** on each input. A blue button means viewers hear it.
- **Record**, and **Go live** to YouTube, Facebook, Twitch, RTMP or SRT. Start with an unlisted or private stream.

## Not tested yet

Real YouTube, Facebook and Twitch accounts, physical cameras and microphones, NDI from another device, AMD and Intel graphics cards, and streams longer than a few minutes. Reports on these are the most useful.

## Reporting a problem

Say what you clicked, what happened, your Windows version and your graphics card. A screenshot helps.
**Never share your stream key or the `data` folder.** That folder holds your saved keys and show.

## Included software

- FFmpeg (GPL), run as a separate program: https://ffmpeg.org. Builds: https://www.gyan.dev/ffmpeg/builds/. Its licence is in `resources/app/bin/LICENSE`.
- Electron (MIT) and Chromium: see `LICENSE` and `LICENSES.chromium.html` in the download.
- NDI is a registered trademark of Vizrt NDI AB. The NDI runtime is not included.