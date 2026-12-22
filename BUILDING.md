# Building

1. Unpack Electron 45.8.2 (win32-x64) and rename `electron.exe` to `LiveStudio.exe`.
2. Copy `app` to `resources/app`.
3. Put `ffmpeg.exe` and `ffprobe.exe` (FFmpeg 9.1 essentials) in `resources/app/bin`.
4. `native/ndi.cs` builds to `bin/ndi.exe` with the .NET Framework 4 compiler: `csc /unsafe /optimize+ /platform:x64`.
