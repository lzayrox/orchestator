import { posix } from "node:path";
import type {
  ExtractedFileSymbols,
  LanguageExtractor,
  LanguageExtractorContext,
} from "../repo-graph.types";

const MOD_DECL_RE = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/gm;
const USE_LOCAL_RE = /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+(crate|super|self)::([\w:]+)/gm;
const PUB_SYMBOL_RE =
  /^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?(?:unsafe\s+)?(?:trait|struct|enum|fn|type)\s+([A-Za-z_]\w*)/gm;
const IMPL_TRAIT_RE =
  /\bimpl(?:<[^>]*>)?\s+([A-Za-z_][\w:]*)(?:<[^>]*>)?\s+for\s+/g;

function findCrateRoot(filePath: string): string {
  const parts = filePath.split("/");
  const srcIndex = parts.lastIndexOf("src");
  if (srcIndex !== -1) {
    return parts.slice(0, srcIndex + 1).join("/");
  }
  return "";
}

function resolveRustModulePath(
  baseDir: string,
  segments: string[],
  allFiles: ReadonlySet<string>,
): string | null {
  for (let len = segments.length; len >= 1; len--) {
    const joined = [baseDir, ...segments.slice(0, len)]
      .filter(Boolean)
      .join("/");
    const normalized = posix.normalize(joined).replace(/^\.\//, "");
    if (allFiles.has(`${normalized}.rs`)) return `${normalized}.rs`;
    if (allFiles.has(`${normalized}/mod.rs`)) return `${normalized}/mod.rs`;
  }
  return null;
}

function uniqueOrdered(items: string[]): string[] {
  return [...new Set(items)];
}

export const rustExtractor: LanguageExtractor = {
  id: "rust",
  extensions: [".rs"],
  extract(
    source: string,
    context: LanguageExtractorContext,
  ): ExtractedFileSymbols {
    const imports: string[] = [];
    const currentDir = posix.dirname(context.filePath);
    const baseName = posix.basename(context.filePath);
    const isModRoot =
      baseName === "mod.rs" || baseName === "lib.rs" || baseName === "main.rs";
    const childModDir = isModRoot
      ? currentDir === "."
        ? ""
        : currentDir
      : [
          currentDir === "." ? "" : currentDir,
          baseName.replace(/\.rs$/, ""),
        ]
          .filter(Boolean)
          .join("/");

    for (const match of source.matchAll(MOD_DECL_RE)) {
      const modName = match[1];
      if (!modName) continue;
      const resolved =
        resolveRustModulePath(childModDir, [modName], context.allFiles) ??
        resolveRustModulePath(
          currentDir === "." ? "" : currentDir,
          [modName],
          context.allFiles,
        );
      if (resolved && resolved !== context.filePath) {
        imports.push(resolved);
      }
    }

    const crateRoot = findCrateRoot(context.filePath);
    const superDir =
      currentDir === "."
        ? ""
        : posix.dirname(currentDir) === "."
          ? ""
          : posix.dirname(currentDir);

    for (const match of source.matchAll(USE_LOCAL_RE)) {
      const anchor = match[1];
      const rawPath = match[2];
      if (!anchor || !rawPath) continue;
      const segments = rawPath.split("::").filter(Boolean);
      const startDir =
        anchor === "crate"
          ? crateRoot
          : anchor === "super"
            ? superDir
            : currentDir === "."
              ? ""
              : currentDir;

      const resolved = resolveRustModulePath(
        startDir,
        segments,
        context.allFiles,
      );
      if (resolved && resolved !== context.filePath) {
        imports.push(resolved);
      }
    }

    const exports: string[] = [];
    for (const match of source.matchAll(PUB_SYMBOL_RE)) {
      if (match[1]) exports.push(match[1]);
    }

    const implementsInterfaces: string[] = [];
    for (const match of source.matchAll(IMPL_TRAIT_RE)) {
      const traitName = match[1]?.split("::").pop();
      if (traitName) implementsInterfaces.push(traitName);
    }

    return {
      imports: uniqueOrdered(imports),
      exports: uniqueOrdered(exports),
      implementsInterfaces: uniqueOrdered(implementsInterfaces),
    };
  },
};
