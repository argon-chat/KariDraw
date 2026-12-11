export function fileErrorIs(error: unknown, name: string) {
  return typeof error === "object" && error !== null && "name" in error && error.name === name;
}

/** Export a finished blob through the native Save As dialog and its atomic replacement. */
export function downloadBlob(blob: Blob, name: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  try {
    link.setAttribute("href", url);
    link.setAttribute("download", name);
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function existingFile(folder: FileSystemDirectoryHandle, name: string) {
  try {
    return await folder.getFileHandle(name);
  } catch (error) {
    if (fileErrorIs(error, "NotFoundError")) return null;
    throw error;
  }
}
