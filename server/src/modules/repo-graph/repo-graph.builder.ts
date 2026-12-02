import { join, posix } from "node:path";
import { projectInspector } from "../project-ecosystem/project-inspector";
import type {
  BuildRepoGraphOptions,
  FileNode,
  LanguageExtractor,
  RepoGraph,
} from "./repo-graph.types";

function normalizePath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function hasIgnoredSegment(filePath: string): boolean {
  const ignored = projectInspector.getIgnoredDirs();
  return filePath.split("/").some((segment) => ignored.has(segment));
}

function getExtension(filePath: string): string {
  const base = posix.basename(filePath);
  const dotIndex = base.lastIndexOf(".");
  if (dotIndex <= 0) return "";
  return base.slice(dotIndex).toLowerCase();
}

function extractGoModuleName(files: Map<string, string>): string | undefined {
  const goMod = files.get("go.mod");
  if (!goMod) return undefined;
  const match = /^\s*module\s+(\S+)/m.exec(goMod);
  return match?.[1];
}

export function buildRepoGraphFromSources(
  files: Record<string, string>,
  options?: BuildRepoGraphOptions,
): RepoGraph {
  const extractors = options?.extractors ?? projectInspector.getExtractors();
  const extractorByExt = new Map<string, LanguageExtractor>();
  for (const extractor of extractors) {
    for (const ext of extractor.extensions) {
      extractorByExt.set(ext.toLowerCase(), extractor);
    }
  }

  const normalizedFiles = new Map<string, string>();
  for (const [rawPath, content] of Object.entries(files)) {
    const normalized = normalizePath(rawPath);
    if (!normalized || hasIgnoredSegment(normalized)) continue;
    normalizedFiles.set(normalized, content);
  }

  const allFiles = new Set<string>(normalizedFiles.keys());
  const goModuleName = extractGoModuleName(normalizedFiles);
  const nodes = new Map<string, FileNode>();
  const implementationsByInterface = new Map<string, string[]>();

  for (const [filePath, source] of normalizedFiles.entries()) {
    const extractor = extractorByExt.get(getExtension(filePath));
    if (!extractor) continue;

    const extracted = extractor.extract(source, {
      filePath,
      allFiles,
      goModuleName,
    });

    nodes.set(filePath, {
      path: filePath,
      imports: extracted.imports.filter((imp) => imp !== filePath),
      importedBy: [],
      exports: extracted.exports,
      implementsInterfaces: extracted.implementsInterfaces,
    });

    for (const iface of extracted.implementsInterfaces) {
      const list = implementationsByInterface.get(iface) ?? [];
      if (!list.includes(filePath)) {
        list.push(filePath);
        implementationsByInterface.set(iface, list);
      }
    }
  }

  for (const node of nodes.values()) {
    for (const importedPath of node.imports) {
      const target = nodes.get(importedPath);
      if (target && !target.importedBy.includes(node.path)) {
        target.importedBy.push(node.path);
      }
    }
  }

  return {
    nodes,
    implementationsByInterface,
  };
}

export async function buildRepoGraph(
  repoPath: string,
  options?: BuildRepoGraphOptions,
): Promise<RepoGraph> {
  const extractors = options?.extractors ?? projectInspector.getExtractors();
  const maxFiles = options?.maxFiles ?? 500;
  const supportedExtensions = new Set<string>();
  for (const extractor of extractors) {
    for (const ext of extractor.extensions) {
      supportedExtensions.add(ext.toLowerCase());
    }
  }

  const candidates = await projectInspector.listProjectFiles(repoPath, {
    maxFiles: maxFiles * 2,
  });
  const filePaths = candidates
    .filter((relPath) => {
      const isGoMod = posix.basename(relPath) === "go.mod";
      return isGoMod || supportedExtensions.has(getExtension(relPath));
    })
    .slice(0, maxFiles);

  const sources: Record<string, string> = {};
  await Promise.all(
    filePaths.map(async (relPath) => {
      try {
        sources[relPath] = await Bun.file(join(repoPath, relPath)).text();
      } catch {
        return;
      }
    }),
  );

  return buildRepoGraphFromSources(sources, { extractors, maxFiles });
}
