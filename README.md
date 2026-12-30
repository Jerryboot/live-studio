# Live Studio

Live streaming and recording software for Windows and Mac: up to 4K, with several destinations at once.

This is a **test version**. Please try it before using it for a real show.

## Install on Windows

1. Download the newest `LiveStudio` zip from **Releases** (not the green "Code" button).
2. Right-click the zip, choose **Extract All**, and pick a normal folder such as Documents. Do not use Program Files.
3. Open `LiveStudio.exe`.

Windows may say "Windows protected your PC", because this test version is not signed. Only continue if you got the file from this page: click **More info**, then **Run anyway**. If Windows asks about network access, allow private networks for NDI and the phone remote.

**Updating:** extract the new version to a new folder. To keep your inputs and settings, close Live Studio and copy the `data` folder from the old version into the new one.

## Install on a Mac

For Macs with an Apple chip (M1 or newer). Intel Macs are not supported yet.

1. Download the newest `LiveStudio-...-mac-test.zip` from **Releases** and double-click it.
2. Drag **Live Studio** into **Applications**, then open it.
3. macOS will block it the first time, because this test version is not registered with Apple. Only continue if you got the file from this page: open **System Settings**, choose **Privacy & Security**, scroll down and click **Open Anyway**.
4. Allow the camera, microphone, local network and screen recording when asked, if you want to use them. After allowing screen recording, reopen Live Studio.

Your inputs, settings and saved keys are in `Library/Application Support/Live Studio` in your home folder, so they stay when you replace the app. On a Mac, the computer's own sound cannot be captured with a screen yet.
## What you need

- Windows 10 or 11, 64-bit, or a Mac with an Apple chip.
- For 4K, a recent graphics card with HEVC or AV1 encoding. It has only been tested on an NVIDIA RTX 5070 Ti so far.
- For NDI input, the free NDI Tools from ndi.video, or vMix. Everything else works without it.

## What to try

- Add a camera, video, screen, web page or NDI source, then **Take live**.
- Lower thirds, tickers, scoreboards, overlays and transitions.
- **Settings** on an input: green screen, colour grading with LUTs, and up to 15 layers.
- **Sound on / Sound off** on each input. A blue button means viewers hear it.
- **Save clip**, at the top. Saves the last 15, 30 or 60 seconds, or 2 minutes, as a vertical video with sound. If the PC struggles, turn it off in the Go live tab under Clips.
- **Follow the person**, in the Go live tab under Vertical picture. Keeps a person's face in the vertical frame. Click a face to make them the main person: someone else is followed while they are away, and the frame returns when they come back. They are recognised by clothes, headwear and face pattern, so people dressed alike can be mixed up. Pictures never leave your PC.
- **Sign language character**. Listens to the show and signs in American Sign Language. Press Download in his Settings the first time (464 MB). He follows English word order and has not been checked by a Deaf signer, so he does not replace an interpreter.
- **Video timeline**, under Preview. Drag the playhead to choose where a video starts, then take it live. To move a video that is already live, click it to show it in Preview too, or use the timeline in its Settings. Viewers see the change straight away.
- **Mixes**. Press + Add mix above the monitors for up to 4 live pictures, each switched on its own. Send each one to a screen, a destination or a recording. All mixes share the same sound.
- **Screens**, in the Outputs tab. Plug in a projector, TV or LED wall and your output fills it. Each screen can show the main show, another mix or one input.
- **Separate starts**. Each destination has its own Go live button, a timer to start it later, and a Sends menu to choose its mix. The Go live button at the top starts every ticked one together.
- **Internet drops**: unplug the internet for a minute during a private or unlisted test stream, then plug it back in. Live Studio should reconnect by itself. The time limit is in the Go live tab.
- **Record one input with one sound**, in the Go live tab under Advanced recording. Tick the box, then choose a picture and a sound, and they are saved together in one file.
- **Vertical 9:16 copy**, in the Go live tab under Recording. Video is centred and titles are refitted.
- **Record**, and **Go live** to YouTube, Facebook, Twitch, RTMP or SRT. Start with an unlisted or private stream.

## Not tested yet

Real YouTube, Facebook and Twitch accounts, physical cameras and microphones, NDI from another device, AMD and Intel graphics cards, and streams longer than a few minutes. Reports on these are the most useful.

## Reporting a problem

Say what you clicked, what happened, your Windows version and your graphics card. A screenshot helps.
**Never share your stream key or the `data` folder.** That folder holds your saved keys and show.

## Included software

- FFmpeg (GPL), run as a separate program: https://ffmpeg.org. Builds: https://www.gyan.dev/ffmpeg/builds/ for Windows, https://ffmpeg.martin-riedl.de for Mac. Its licence is in `resources/app/bin/LICENSE`.
- Electron (MIT) and Chromium: see `LICENSE` and `LICENSES.chromium.html` in the download.
- sherpa-onnx (Apache 2.0, https://github.com/k2-fsa/sherpa-onnx) and ONNX Runtime (MIT, https://github.com/microsoft/onnxruntime) turn speech into words, with the Microsoft Visual C++ runtime on Windows.
- The speech model is not included. The app downloads it from the sherpa-onnx page when you ask. It is NVIDIA's Nemotron Speech Streaming English 0.6b, licensed by NVIDIA Corporation under the NVIDIA Open Model License: https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/
- NDI is a registered trademark of Vizrt NDI AB. The NDI runtime is not included.