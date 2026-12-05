import { stat } from "node:fs/promises";
import { resolveSafePath } from "./safe-path";
import { WORKTREE_LIMITS, formatNumberedLines } from "./worktree-policy";

export interface PreloadTargetFilesResult {
  preloadedFiles: string[];
  missingFiles: string[];
  skippedFiles: string[];
  block: string;
}

export async function preloadTargetFiles(
  worktreePath: string,
  targetFiles: string[],
  limits: {
    maxTotalChars?: number;
    maxFileChars?: number;
  } = {},
): Promise<PreloadTargetFilesResult> {
  const maxTotalChars =
    limits.maxTotalChars ?? WORKTREE_LIMITS.maxPreloadTotalChars;
  const maxFileChars =
    limits.maxFileChars ?? WORKTREE_LIMITS.maxPreloadFileChars;

  const uniquePaths = [...new Set(targetFiles.map((p) => p.trim()).filter(Boolean))];
  if (uniquePaths.length === 0) {
    return { preloadedFiles: [], missingFiles: [], skippedFiles: [], block: "" };
  }

  const preloadedFiles: string[] = [];
  const missingFiles: string[] = [];
  const skippedFiles: string[] = [];
  const sections: string[] = [];
  let totalChars = 0;

  for (const relPath of uniquePaths) {
    let absPath: string;
    try {
      absPath = resolveSafePath(worktreePath, relPath);
    } catch {
      skippedFiles.push(relPath);
      continue;
    }

    try {
      const info = await stat(absPath);
      if (!info.isFile() || info.size > WORKTREE_LIMITS.maxFileBytes) {
        skippedFiles.push(relPath);
        continue;
      }

      const content = await Bun.file(absPath).text();
      if (content.length > maxFileChars) {
        skippedFiles.push(relPath);
        continue;
      }

      const lines = content.split("\n");
      const lineCount = lines.length;
      const section = `=== ${relPath} (lines 1-${lineCount} of ${lineCount}) ===\n${formatNumberedLines(lines, 1)}`;

      if (totalChars + section.length > maxTotalChars) {
        skippedFiles.push(relPath);
        continue;
      }

      sections.push(section);
      preloadedFiles.push(relPath);
      totalChars += section.length;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        missingFiles.push(relPath);
      } else {
        skippedFiles.push(relPath);
      }
    }
  }

  return {
    preloadedFiles,
    missingFiles,
    skippedFiles,
    block: sections.join("\n\n"),
  };
}
