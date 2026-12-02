import { posix } from "node:path";
import type {
  ExtractedFileSymbols,
  LanguageExtractor,
  LanguageExtractorContext,
} from "../repo-graph.types";

const TS_JS_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"] as const;

const STATIC_IMPORT_FROM_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?[^;'"`]*?\bfrom\s+["']([^"']+)["']/g;

const SIDE_EFFECT_IMPORT_RE = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;

const EXPORT_RE =
  /\bexport\s+(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:class|interface|function|type|const|let|var|enum)\s+([A-Za-z_$][\w$]*)/g;

const IMPLEMENTS_RE =
  /\bclass\s+[A-Za-z_$][\w$]*(?:<[^>{]*>)?(?:\s+extends\s+[^\s{]+)?\s+implements\s+([^{]+)/g;

function getLoader(filePath: string): "ts" | "tsx" | "js" | "jsx" {
  if (filePath.endsWith(".tsx")) return "tsx";
  if (filePath.endsWith(".jsx")) return "jsx";
  if (filePath.endsWith(".ts") || filePath.endsWith(".mts")) return "ts";
  return "js";
}

function findSrcRoot(filePath: string): string {
  const parts = filePath.split("/");
  const srcIndex = parts.lastIndexOf("src");
  if (srcIndex !== -1) {
    return parts.slice(0, srcIndex + 1).join("/");
  }
  return "src";
}

function resolveCandidate(
  basePath: string,
  allFiles: ReadonlySet<string>,
): string | null {
  const normalized = posix.normalize(basePath).replace(/^\.\//, "");
  if (allFiles.has(normalized)) return normalized;

  const withoutJsExt = normalized.replace(/\.(m|c)?jsx?$/, "");
  for (const ext of TS_JS_EXTENSIONS) {
    const withExt = `${withoutJsExt}${ext}`;
    if (allFiles.has(withExt)) return withExt;
  }

  for (const ext of TS_JS_EXTENSIONS) {
    const indexPath = `${normalized}/index${ext}`;
    if (allFiles.has(indexPath)) return indexPath;
  }

  return null;
}

function resolveImportSpecifier(
  specifier: string,
  filePath: string,
  allFiles: ReadonlySet<string>,
): string | null {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const dir = posix.dirname(filePath);
    const joined = dir === "." ? specifier : `${dir}/${specifier}`;
    return resolveCandidate(joined, allFiles);
  }

  if (specifier.startsWith("@/")) {
    const srcRoot = findSrcRoot(filePath);
    const joined = `${srcRoot}/${specifier.slice(2)}`;
    return resolveCandidate(joined, allFiles);
  }

  return null;
}

function uniqueOrdered(items: string[]): string[] {
  return [...new Set(items)];
}

export const tsJsExtractor: LanguageExtractor = {
  id: "ts-js",
  extensions: TS_JS_EXTENSIONS,
  extract(
    source: string,
    context: LanguageExtractorContext,
  ): ExtractedFileSymbols {
    const rawSpecifiers: string[] = [];

    for (const match of source.matchAll(STATIC_IMPORT_FROM_RE)) {
      if (match[1]) rawSpecifiers.push(match[1]);
    }
    for (const match of source.matchAll(SIDE_EFFECT_IMPORT_RE)) {
      if (match[1]) rawSpecifiers.push(match[1]);
    }

    try {
      const transpiler = new Bun.Transpiler({
        loader: getLoader(context.filePath),
      });
      for (const item of transpiler.scanImports(source)) {
        rawSpecifiers.push(item.path);
      }
    } catch {
      rawSpecifiers.push();
    }

    const imports: string[] = [];
    for (const specifier of uniqueOrdered(rawSpecifiers)) {
      const resolved = resolveImportSpecifier(
        specifier,
        context.filePath,
        context.allFiles,
      );
      if (resolved && resolved !== context.filePath) {
        imports.push(resolved);
      }
    }

    const exports: string[] = [];
    for (const match of source.matchAll(EXPORT_RE)) {
      if (match[1]) exports.push(match[1]);
    }

    const implementsInterfaces: string[] = [];
    for (const match of source.matchAll(IMPLEMENTS_RE)) {
      const clause = match[1];
      if (!clause) continue;
      for (const part of clause.split(",")) {
        const cleaned = part
          .replace(/<[^>]*>/g, "")
          .trim()
          .split(".")
          .pop();
        if (cleaned && /^[A-Za-z_$][\w$]*$/.test(cleaned)) {
          implementsInterfaces.push(cleaned);
        }
      }
    }

    return {
      imports: uniqueOrdered(imports),
      exports: uniqueOrdered(exports),
      implementsInterfaces: uniqueOrdered(implementsInterfaces),
    };
  },
};
