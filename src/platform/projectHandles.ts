import { decodeProject, MAX_PROJECT_BYTES } from "../document/projectFile";
import { fileErrorIs } from "./fileWrites";

const types = [{ description: "KariDraw drawing", accept: { "application/x-karidraw": [".kari"] } }];

export function projectFilename(input: string) {
  const base = input.trim().replace(/\.kari$/i, "");
  if (!base || /[<>:"/\\|?*]|[. ]$/.test(base) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(base)) return null;
  for (const char of base) if (char.charCodeAt(0) < 32) return null;
  return base.length <= 250 ? base + ".kari" : null;
}

export async function pickProject() {
  const [handle] = await showOpenFilePicker({ types, id: "karidraw-projects", title: "Open drawing" });
  if (!handle) return;
  try {
    const file = await handle.getFile();
    if (file.size > MAX_PROJECT_BYTES) throw new Error("The project exceeds the supported file size.");
    const project = await decodeProject(new Uint8Array(await file.arrayBuffer()));
    return { handle, project, size: file.size, modified: file.lastModified };
  } catch (error) {
    throw new Error(
      `Could not open ${handle.name}. ${error instanceof Error ? error.message : "The file could not be read."}`,
    );
  }
}

export type OpenedProject = NonNullable<Awaited<ReturnType<typeof pickProject>>>;
export type ProjectTarget = Pick<OpenedProject, "handle" | "size" | "modified">;

export function chooseProjectFolder(startIn?: FileSystemHandle) {
  return showDirectoryPicker({ id: "karidraw-projects", title: "Choose drawing folder", mode: "readwrite", startIn });
}

export async function writeProjectFile(target: ProjectTarget, bytes: Uint8Array<ArrayBuffer>) {
  const { handle } = target;
  const writer = await handle.createWritable();
  try {
    await writer.write(bytes);
    // The original still exists while the stream writes its swap file. Check just before replacing it.
    const current = await handle.getFile();
    if (current.size !== target.size || current.lastModified !== target.modified)
      throw new Error(
        `${handle.name} has changed on disk. Use Save as to keep both versions or choose which to replace.`,
      );
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
  const saved = await handle.getFile();
  return { handle, size: saved.size, modified: saved.lastModified };
}

export async function writableProject(handle: FileSystemFileHandle) {
  // Restored and read-only handles need activation here, before any asynchronous encoding.
  try {
    if ((await handle.requestPermission({ mode: "readwrite" })) === "granted") return;
  } catch (error) {
    if (!fileErrorIs(error, "NotAllowedError")) throw error;
  }
  throw new Error("Write access was denied. Use Save as to choose another location.");
}
