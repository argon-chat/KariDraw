import { PAPERS, type Paper } from "../model";

/** Points the autosaved working copy back to its last explicit save. */
export interface ProjectBinding {
  handle: FileSystemFileHandle;
  state: number;
  active: string;
  paper: Paper;
  size: number;
  modified: number;
}

export function isProjectBinding(value: unknown): value is ProjectBinding {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<ProjectBinding>;
  return (
    data.handle instanceof FileSystemFileHandle &&
    Number.isSafeInteger(data.state) &&
    typeof data.active === "string" &&
    PAPERS.some((paper) => paper === data.paper) &&
    typeof data.size === "number" &&
    Number.isSafeInteger(data.size) &&
    data.size >= 0 &&
    typeof data.modified === "number" &&
    Number.isFinite(data.modified)
  );
}
