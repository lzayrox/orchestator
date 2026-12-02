import { posix } from "node:path";

export function uniqueOrdered(items: string[]): string[] {
  return [...new Set(items)];
}

export function normalizeRelativePosix(pathValue: string): string {
  return posix.normalize(pathValue).replace(/^\.\//, "");
}
