# KariDraw

KariDraw is a native drawing editor for pen and mouse, built with Vue, TypeScript, Skathi and WebGPU. Write source, comments, UI copy, documentation and test descriptions in English. Keep Unicode coverage in file-format fixtures.

## Development

- Install dependencies with `bun install --frozen-lockfile`. Use `bun dev` for hot reload.
- Run `bun fmt`, `sk check`, `bun run typecheck` and `bun test` after changes. Build the Windows app with `bun run build`.
- For input, panel, storage and GPU changes, run `bun run test:native` on Windows with WebGPU. The test drives a real Skathi window with injected pen events and an isolated profile. After building, run `bun run test:native --packaged` against the generated executable.
- After editing Slang, run `sk check` first. The CLI regenerates adjacent `*.slang.d.ts` files from shader reflection. Commit the declarations with their shaders.
- Before signing an authorized commit with the Windows user `ls-mi`'s OpenPGP key, apply the `git-gpg-sign` skill.

## Editor boundaries

| Location | Responsibility |
| --- | --- |
| `src/editor/workspace.ts`, `src/editor/` | Assemble a single editor instance. Connect preferences, commands, shortcuts, import and export. |
| `src/App.vue`, `src/components/` | Application shell and panels. Top-level panels use `useEditor()`. Reusable controls receive props and emit events. |
| `src/model.ts`, `src/document/`, `src/sketchbook.ts` | Persistent types, document commands, undo, redo and IndexedDB. Edit content through commands so history and recording see the same operations. |
| `src/document/projectFile.ts`, `src/editor/projectFiles.ts`, `src/platform/projectHandles.ts` | Editable project format, switching drawings and file access. Autosave keeps the working copy and its link to the project file. |
| `src/surface/`, `src/surface.ts` | Pointer lifecycle, coordinate transforms, selection and camera. Each gesture draft commits once or is cancelled. |
| `src/brushes/`, `src/ink.ts` | Brush geometry, pressure, segmentation of long strokes and previews. |
| `src/render/`, `src/renderer.ts`, `src/shaders/` | GPU resources, pipelines, layer caching, compositing and pixel readback. Derive buffer layouts and bindings from Slang. |
| `src/platform/`, `src/export/` | Native image codecs, raster patches, file access and vector export. |
| `src/recording/`, `src/recording/codec/` | Journal, player, timeline and SKEV binary format. Preserve wire identifiers and how earlier strokes render. |

Use screen coordinates for input and navigation. Store artwork and canvas bounds in document coordinates. Keep high-frequency pointer samples and GPU resources outside deep Vue reactivity.

The fixed sheet is centred on the document origin. Preserve geometry outside its edges on resize. Keep native image decoding in `src/platform/`, placement and editor commands in `src/editor/`, and raster resource limits in `src/document/rasterLimits.ts`.

A `.kari` project stores editable layers, strokes, raster patches, paper, the active layer and the canvas size. A `.skev` recording stores actions over time. When geometry, history or a codec changes, open the older fixtures in `test/fixtures/` and verify playback of a new drawing. Cover long strokes and raster smudges in project round trips. For save changes, test cancellation, external file modifications and saving through a restored file handle after restart.

## Extensions

`src/editor/extensions.ts` defines the `EditorExtension` contract. The painting menu and document commands use the registry owned by their editor instance. Each contribution combines its extension ID and its local command or preset ID.

```ts
const unload = editor.extensions.register({
  id: "studio.ink",
  brushes: [{ id: "fine", title: "Fine ink", tool: "pen", settings: { size: 1.2 } }],
});
// The host calls unload() when the extension is disabled.
```

Persist the resolved brush engine and stroke settings so a drawing can reopen after a preset is removed. A new brush engine needs a compatible representation of its geometry and a replay test. A future Skathi 0.13 plugin adapter can register and release contributions through this contract.

Record SDK issues with the version, reproduction steps and observed result. [Skathi notes](docs/skathi-notes.md) · [File format support](docs/file-formats.md) · [Skathi documentation](https://skathi.land/llms.txt)
