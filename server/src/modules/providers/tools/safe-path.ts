import { existsSync, realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

function isOutsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel.startsWith("..") || rel.startsWith("/");
}

export function resolveSafePath(worktreePath: string, target = "."): string {
  const root = existsSync(worktreePath)
    ? realpathSync(worktreePath)
    : resolve(worktreePath);
  const full = resolve(root, target);
  if (isOutsideRoot(root, full)) {
    throw new Error(`Access denied outside worktree: ${target}`);
  }
  if (existsSync(full)) {
    const realTarget = realpathSync(full);
    if (isOutsideRoot(root, realTarget)) {
      throw new Error(`Symlink escapes worktree: ${target}`);
    }
    return realTarget;
  }
  const parent = dirname(full);
  if (existsSync(parent)) {
    const realParent = realpathSync(parent);
    if (isOutsideRoot(root, realParent)) {
      throw new Error(`Parent symlink escapes worktree: ${target}`);
    }
  }
  return full;
}
