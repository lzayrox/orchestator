import { posix } from "node:path";
import type {
  ExtractedFileSymbols,
  LanguageExtractor,
  LanguageExtractorContext,
} from "../repo-graph.types";

const FROM_IMPORT_RE = /^\s*from\s+(\.*)([\w.]*)\s+import\s+([^\n#]+)/gm;
const DIRECT_IMPORT_RE = /^\s*import\s+([^\n#]+)/gm;
const CLASS_DEF_RE = /^\s*class\s+([A-Za-z_]\w*)(?:\s*\(([^)]*)\))?\s*:/gm;
const FUNC_DEF_RE = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/gm;

const IGNORED_BASES = new Set([
  "object",
  "ABC",
  "Protocol",
  "Enum",
  "Exception",
  "BaseException",
  "TypedDict",
  "NamedTuple",
]);

function resolvePythonModule(
  basePath: string,
  allFiles: ReadonlySet<string>,
): string | null {
  const normalized = posix.normalize(basePath).replace(/^\.\//, "");
  if (!normalized || normalized === ".") return null;
  if (allFiles.has(`${normalized}.py`)) return `${normalized}.py`;
  if (allFiles.has(`${normalized}/__init__.py`)) {
    return `${normalized}/__init__.py`;
  }
  return null;
}

function uniqueOrdered(items: string[]): string[] {
  return [...new Set(items)];
}

export const pythonExtractor: LanguageExtractor = {
  id: "python",
  extensions: [".py"],
  extract(
    source: string,
    context: LanguageExtractorContext,
  ): ExtractedFileSymbols {
    const imports: string[] = [];
    const currentDir = posix.dirname(context.filePath);

    for (const match of source.matchAll(FROM_IMPORT_RE)) {
      const dots = match[1] ?? "";
      const modulePart = match[2] ?? "";
      const importedNames = match[3] ?? "";

      let baseDir = "";
      if (dots.length > 0) {
        const upLevels = dots.length - 1;
        const dirParts = currentDir === "." ? [] : currentDir.split("/");
        baseDir = dirParts.slice(0, Math.max(0, dirParts.length - upLevels)).join("/");
      }

      const modRel = modulePart ? modulePart.replace(/\./g, "/") : "";
      const fullBase = [baseDir, modRel].filter(Boolean).join("/");

      const directMatch = resolvePythonModule(fullBase, context.allFiles);
      if (directMatch && directMatch !== context.filePath) {
        imports.push(directMatch);
        continue;
      }

      for (const rawName of importedNames.split(",")) {
        const name = rawName.trim().split(/\s+as\s+/)[0]?.trim();
        if (!name || name === "*") continue;
        const subBase = [fullBase, name].filter(Boolean).join("/");
        const subMatch = resolvePythonModule(subBase, context.allFiles);
        if (subMatch && subMatch !== context.filePath) {
          imports.push(subMatch);
        }
      }
    }

    for (const match of source.matchAll(DIRECT_IMPORT_RE)) {
      const clause = match[1] ?? "";
      for (const rawMod of clause.split(",")) {
        const mod = rawMod.trim().split(/\s+as\s+/)[0]?.trim();
        if (!mod) continue;
        const resolved = resolvePythonModule(
          mod.replace(/\./g, "/"),
          context.allFiles,
        );
        if (resolved && resolved !== context.filePath) {
          imports.push(resolved);
        }
      }
    }

    const exports: string[] = [];
    const implementsInterfaces: string[] = [];

    for (const match of source.matchAll(CLASS_DEF_RE)) {
      const className = match[1];
      if (className && !className.startsWith("_")) {
        exports.push(className);
      }
      const bases = match[2];
      if (!bases) continue;
      for (const rawBase of bases.split(",")) {
        const cleaned = rawBase
          .replace(/\[[^\]]*\]/g, "")
          .trim()
          .split(".")
          .pop();
        if (
          cleaned &&
          !IGNORED_BASES.has(cleaned) &&
          /^[A-Za-z_]\w*$/.test(cleaned)
        ) {
          implementsInterfaces.push(cleaned);
        }
      }
    }

    for (const match of source.matchAll(FUNC_DEF_RE)) {
      const fnName = match[1];
      if (fnName && !fnName.startsWith("_")) {
        exports.push(fnName);
      }
    }

    return {
      imports: uniqueOrdered(imports),
      exports: uniqueOrdered(exports),
      implementsInterfaces: uniqueOrdered(implementsInterfaces),
    };
  },
};
