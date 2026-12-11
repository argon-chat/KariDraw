# Skathi in KariDraw

These observations were verified on Windows with the Skathi 0.12.0 CLI, runtime and native test host.

## Pen input and capture loss

One `pointermove` can contain several hardware samples. Each entry in `getCoalescedEvents()` carries coordinates, pressure and time. Using only the last entry cuts corners on fast strokes. KariDraw consumes the entire batch for brushes, lasso fills and selection outlines. [Pen input](https://skathi.land/guides/pen-input/)

Windows can release pointer capture when the input source changes. The runtime can also recover from a missed pen release by sending `pointercancel` at a later hover position. Appending that position to a stroke draws a line across the canvas. KariDraw finishes a stroke at its last confirmed sample on `pointercancel` or `lostpointercapture`. It discards selection and layer-move previews on cancellation. Tests cover capture loss and the next stroke.

## Confirming a colour

The native colour picker sends `input` for intermediate values and `change` for the confirmed colour. Adding every intermediate value displaces the artist's previous colours. KariDraw updates recent colours on confirmation. [Form controls](https://skathi.land/elements/form-controls/)

## Native test entry points

Place a test entry point in `%TEMP%` on drive C and import a TypeScript file from the project on drive Z using its absolute path. The 0.12.0 test builder tries to create a file such as `modules/Z:__KariDraw__src__renderer.js`. Windows returns `EINVAL` for the colon inside the name. Keep test entry points in the project and use relative imports. The isolated data profile can still live on a different drive.

When an individual native test entry sits directly inside `.sk-test`, the 0.12.0 test builder can scan previous builds in `.sk-test/dists` as source. Running `launch({ app: ".sk-test/probe.ts" })` after building the editor produced a `createStaticVNode` error referring to a generated `vendor.js`. An isolated entry such as `.sk-test/probe/src/main.ts` built successfully with the same code.

A nested fixture importing `src/document/drawing` outside its source tree failed to start with `module not found` on the same drive. Pre-bundling the fixture with Bun while keeping Vue and Skathi as runtime imports let the native recovery test start and run across restarts.

## Testing window close

In the Windows test host, `locator("#window-close").click({ real: true })` left the window open despite `--window-control: close`. Sending `Process.CloseMainWindow()` to the test process delivered the expected `close-requested` event. The native test sends this message to its own window, then relaunches the app to verify recovery. A direct `window.close()` bypasses the cancellable event used to flush IndexedDB. [Application close](https://skathi.land/guides/closing-and-background/)

## Multi-picture JPEG import

Open a two-picture MPO as `image/jpeg` and await `decoder.tracks.ready`. On Windows 0.12.0 the track reported `animated: false` and `frameCount: 1` for a file whose MPF index and Pillow reader both identified two pictures. KariDraw checks the JPEG APP2 marker for an MPF index before importing. The same native track API reported both frames in two-frame APNG, WebP and GIF files and correctly returned one frame for a single-frame APNG. [ImageDecoder](https://skathi.land/std/image-decoder/)

## Replacing a project file

Selecting an existing 19-byte file in `showSaveFilePicker()` on Windows 0.12.0 immediately reduced its size to zero, before `createWritable()` ran. A subsequent `write()` followed by `abort()` left it empty. The atomic replacement described in the documentation applies to the writable stream. [File System Access](https://skathi.land/web-platform/file-system-access/)

KariDraw collects the new name and uses `showDirectoryPicker({ mode: "readwrite" })`. Calling `directory.getFileHandle(name, { create: true })` preserves an existing file. The original bytes remained intact after selection, after writing to the stream, and after `abort()`. Only a successful `close()` published the new bytes. The same sequence worked on a handle returned by `showOpenFilePicker()`.

`appFiles.getPathForFile(directory)` returned the selected directory's absolute path. The separate `skathi:fs` permission check still returned `EFORBIDDEN` for both an atomic overwrite and an atomic exclusive create within that directory.

After restart, IndexedDB restored the `FileSystemFileHandle`. Before user interaction, read and write permissions were `prompt`, `getFile()` returned `NotAllowedError`, and `requestPermission()` returned `SecurityError`. From a user click handler, `requestPermission({ mode: "readwrite" })` returned `granted` and the restored handle could read and save the file. [Restoring a file handle](https://skathi.land/web-platform/file-system-access/)
