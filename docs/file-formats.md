# File formats

## What KariDraw opens and saves

| Format | Read in KariDraw | Write in KariDraw | What travels with the file |
| --- | --- | --- | --- |
| KariDraw (`.kari`) | Open drawing | Save, Save as | Editable strokes, placed images, layers, paper, active layer and canvas dimensions. Version 1 drawings open with an infinite canvas. |
| Draw recording (`.skev`) | Open recording, drop to play | Save recording | Timed drawing and editing actions, including canvas changes and inserted images. Older 2.0 recordings play on an infinite canvas. |
| PNG | Import one still | Export on paper or with transparency | Lossless RGBA colour and alpha at the editor's 8-bit precision. Animated PNGs are declined. |
| JPEG (`.jpg`, `.jpeg`, `.jpe`, `.jfif`) | Import one photo | — | Baseline and progressive photos appear upright using EXIF orientation. Multi-picture JPEGs are declined. |
| WebP | Import one still | — | Lossy and lossless input, including transparency. Animated WebP is declined. |
| BMP | Import | — | Bitmap pixels and alpha where the source provides it. |
| GIF | Import one still | — | Palette colours and transparency. A multi-frame GIF needs an animation workflow. |
| TGA, QOI | Import | — | One raster layer. Both support alpha and suit texture and asset workflows. |
| SVG | — | Export | Brush paths, layer groups, masks and embedded PNGs for raster artwork. The fixed sheet sets the viewBox and clips the exported drawing. |

Choose **Import image…** (`Ctrl+Shift+I`) or drop one or more files on the editor. Images appear as named layers above the active layer, in selection order, with one undo step per image. A fixed sheet centres each image and scales it down to fit if necessary. On an infinite canvas it appears at the centre of the current view at its original scale. The project embeds the full decoded pixels, including transparency, so the source file can move. Camera metadata, embedded colour profiles and original compression are outside the saved project representation.

Click the dimensions in the corner of the workspace or use **Canvas size…** (`Ctrl+Alt+C`) to select a preset, enter a pixel size or switch to an infinite canvas. Sketch is 1600 × 1200, Square is 2048 × 2048, A4 is 2480 × 3508 (the pixel count at 300 ppi), and HD is 1920 × 1080. Resizing changes the sheet around its centre. Existing strokes and image pixels beyond the edges stay in the document and reappear when the sheet grows.

An imported file can use up to 68 MiB, 8,192 pixels per side and 16,777,216 pixels in total. The complete drawing has a budget of 32 million raster pixels across images and paint patches. A recording also has its own file and event budgets. A fixed sheet can be 1–8,192 pixels per side. PNG export offers 1×, 2× and 4× within the 8,192-pixel output limit. SVG keeps document dimensions.

## Formats available through Skathi 0.12

The Windows 0.12.0 native host encoded and decoded a 4 × 4 image with every encoder below, including the Netpbm aliases. It also decoded a static SVG and a BC1 DDS sample. The limits below apply to the native API and matter when exposing each format in the editor. [Skathi image decoder](https://skathi.land/std/image-decoder/) · [Skathi image encoder](https://skathi.land/std/image-encoder/)

| Candidate | What we can add | Constraint or product decision |
| --- | --- | --- |
| JPEG export | A flattened photo or illustration with selectable quality | Pick a background for transparent pixels. Passing them straight to the JPEG encoder composites them on black. |
| WebP export | Lossless RGBA output | The native encoder writes lossless WebP. A lossy quality slider would require another encoder. |
| BMP, TGA, QOI export | Flat images, including alpha | Each can use the existing export pixels. The format picker and extension handling need entries and round-trip tests. |
| TIFF (`.tif`, `.tiff`) | Import page one or export a single uncompressed RGBA image | The decoder exposes the first page at 8 bits per channel. Page selection, layers and high-bit-depth print work need additional support. |
| Static GIF export | One palette image | At most 256 colours and binary transparency. Soft edges and gradients need a preview of the quantized result. |
| APNG, animated GIF, animated WebP | Read individual composited frames | A frame or sequence importer must handle timing and frame selection. Native encoders write single images. Animated output needs a sequence encoder. |
| SVG import | Place a rasterized SVG at a chosen size | Text uses installed fonts. Editable paths, text, gradients and filters require an SVG-to-document importer. KariDraw already writes SVG from its own geometry. |
| ICO, CUR | Import one embedded image. Export a single-size ICO | The decoder chooses by bit depth, then size. ICO output is at most 256 × 256. Multi-resolution icons and cursor hotspots need container support. |
| Netpbm (`.pbm`, `.pgm`, `.ppm`, `.pam`) | Read the family and export PAM | All encoder aliases produce binary RGBA PAM. Genuine PBM, PGM and PPM output needs the corresponding sample packing and header. |
| Farbfeld (`.ff`) | Flat import and export | Input is reduced to 8 bits per channel. Encoding widens those samples to 16 bits, so source precision cannot round-trip. |
| Radiance HDR (`.hdr`) | A display-range raster import or export | The decoder clips values above 1. The native writer accepts 8-bit pixels. Preserving highlights requires a floating-point document and an HDR conversion path. |
| DDS | Import the top level of BC1, BC2 or BC3 textures with side lengths divisible by four | The standard library exposes one mip level and provides no DDS encoder. Other compression families and mip chains need a texture codec. |

## Layered documents and additional codecs

| Format | Feasible scope | What is missing |
| --- | --- | --- |
| OpenRaster (`.ora`) | Exchange named raster layers, order, offsets, opacity and supported blends with Krita and GIMP | Read and write the ZIP container, map `stack.xml`, render each layer to PNG and produce the merged image and thumbnail. KariDraw brush strokes become pixels on ORA export. [OpenRaster layout](https://www.openraster.org/baseline/file-layout-spec.html) |
| Photoshop (`.psd`, `.psb`) | Import a saved composite where present, or build an adapter for ordinary pixel layers | Channels, layer masks, adjustments, text and smart objects need their own mapping. PSB also permits documents beyond the editor's memory limits. Full editable round-trip exceeds the current model. [Adobe file format specification](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) |
| Krita (`.kra`, `.krz`) | Extract the merged PNG in a KRA as a flat reference image | KRZ omits that preview. Editable Krita layers, masks and paint data need a Krita document reader. [Krita file formats](https://docs.krita.org/en/general_concepts/file_formats/file_kra.html) |
| GIMP (`.xcf`) | A dedicated reader could reconstruct a subset of raster layers | Layer groups, channels, masks, compositing modes and precision must be mapped. OpenRaster is a smaller interchange target. [GIMP XCF specification](https://developer.gimp.org/core/standards/xcf/) |
| Procreate (`.procreate`) | Artists can share a flattened PNG today. Layered interchange could use a future PSD adapter | The native format stores app-specific layers, masks and time-lapse data. Skathi has no document reader for it. [Procreate file types](https://help.procreate.com/procreate/handbook/gallery/gallery-file-types) |
| PDF | Render a chosen page into a layer, or export the finished sheet as a one-page PDF | Import needs a PDF renderer and page selection. Export needs a PDF writer and an explicit conversion from document pixels to the printed page size. |
| AI, EPS | Place rendered artwork using an appropriate PDF or PostScript interpreter | PDF-compatible AI files can use a PDF renderer. Reconstructing editable paths, fonts, artboards and print colours needs a vector document adapter. |
| AVIF, HEIF/HEIC, JPEG XL | Add flat still import or export through an extra codec or a future platform adapter | The installed decoder and encoder both report these types as unsupported. An adapter would also need to define handling of multiple images, HDR and colour profiles. |
| OpenEXR (`.exr`) | A separate codec and tone mapping could produce an 8-bit reference image | Preserving float samples, named channels and values above display white requires changes to storage, compositing and export. [OpenEXR technical introduction](https://openexr.com/en/latest/TechnicalIntroduction.html) |
| Camera raw (DNG, CR3, NEF, ARW) | Import a developed RGB image through a RAW processor | Sensor decoding, demosaicing where applicable, camera profiles and white balance belong before the RGBA8 import stage. |

For artists sharing layered work, OpenRaster is the next practical interchange format. For posting a finished drawing, JPEG and lossless WebP export can use the existing Skathi encoders.
