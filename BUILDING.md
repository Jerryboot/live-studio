# Building

1. Unpack Electron 45.8.2 (win32-x64) and rename `electron.exe` to `LiveStudio.exe`.
2. Copy `app` to `resources/app`.
3. Put `ffmpeg.exe` and `ffprobe.exe` (FFmpeg 9.1 essentials) in `resources/app/bin`.
4. Put `sherpa-onnx-c-api.dll` and `onnxruntime.dll` (sherpa-onnx 2.0.4, win-x64-shared-MD-Release) in `resources/app/bin/hear`. `native/hear.cs` builds to `hear.exe` there.
5. `native/ndi.cs` builds to `bin/ndi.exe` with the .NET Framework 4 compiler: `csc /unsafe /optimize+ /platform:x64`.
