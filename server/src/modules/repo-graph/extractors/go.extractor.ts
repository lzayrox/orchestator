import { posix } from "node:path";
import type {
  ExtractedFileSymbols,
  LanguageExtractor,
  LanguageExtractorContext,
} from "../repo-graph.types";

const IMPORT_BLOCK_RE = /\bimport\s*\(([\s\S]*?)\)/g;
const IMPORT_SINGLE_RE = /^\s*import\s+(?:[\w._]+\s+)?"([^"]+)"/gm;
const QUOTED_PATH_RE = /"([^"]+)"/g;
const EXPORTED_TYPE_RE = /^\s*type\s+([A-Z]\w*)\b/gm;
const EXPORTED_FUNC_RE = /^\s*func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)\s*\(/gm;

function collectImportPaths(source: string): string[] {
  const paths: string[] = [];

  for (const match of source.matchAll(IMPORT_SINGLE_RE)) {
    if (match[1]) paths.push(match[1]);
  }

  for (const match of source.matchAll(IMPORT_BLOCK_RE)) {
    const block = match[1] ?? "";
    for (const lineMatch of block.matchAll(QUOTED_PATH_RE)) {
      if (lineMatch[1]) paths.push(lineMatch[1]);
    }
  }

  return paths;
}

function uniqueOrdered(items: string[]): string[] {
  return [...new Set(items)];
}

export const goExtractor: LanguageExtractor = {
  id: "go",
  extensions: [".go"],
  extract(
    source: string,
    context: LanguageExtractorContext,
  ): ExtractedFileSymbols {
    const imports: string[] = [];
    const modulePrefix = context.goModuleName
      ? `${context.goModuleName.replace(/\/+$/, "")}/`
      : null;

    if (modulePrefix) {
      for (const importPath of collectImportPaths(source)) {
        if (!importPath.startsWith(modulePrefix)) continue;
        const pkgDir = importPath.slice(modulePrefix.length).replace(/\/+$/, "");
        for (const candidate of context.allFiles) {
          if (
            candidate === context.filePath ||
            !candidate.endsWith(".go") ||
            candidate.endsWith("_test.go")
          ) {
            continue;
          }
          if (posix.dirname(candidate) === pkgDir) {
            imports.push(candidate);
          }
        }
      }
    }

    const exports: string[] = [];
    for (const match of source.matchAll(EXPORTED_TYPE_RE)) {
      if (match[1]) exports.push(match[1]);
    }
    for (const match of source.matchAll(EXPORTED_FUNC_RE)) {
      if (match[1]) exports.push(match[1]);
    }

    return {
      imports: uniqueOrdered(imports),
      exports: uniqueOrdered(exports),
      implementsInterfaces: [],
    };
  },
};
