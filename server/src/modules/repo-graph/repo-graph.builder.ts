import { join, posix } from "node:path";
import { goExtractor } from "./extractors/go.extractor";
import { pythonExtractor } from "./extractors/python.extractor";
import { rustExtractor } from "./extractors/rust.extractor";
import { tsJsExtractor } from "./extractors/ts-js.extractor";
import type {
  BuildRepoGraphOptions,
  FileNode,
  LanguageExtractor,
  RepoGraph,
} from "./repo-graph.types";

const DEFAULT_EXTRACTORS: LanguageExtractor[] = [
  tsJsExtractor,
  pythonExtractor,
  rustExtractor,
  goExtractor,
];

const IGNORED_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".next",
  "target",
  "__pycache__",
  ".venv",
  "venv",
]);

function normalizePath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function hasIgnoredSegment(filePath: string): boolean {
  return filePath.split("/").some((segment) => IGNORED_SEGMENTS.has(segment));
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
  const extractors = options?.extractors ?? DEFAULT_EXTRACTORS;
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

async function scanRepositoryFiles(
  repoPath: string,
  supportedExtensions: ReadonlySet<string>,
  maxFiles: number,
): Promise<string[]> {
  const candidates: string[] = [];

  try {
    const proc = Bun.spawn(
      ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
      {
        cwd: repoPath,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const out = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    if (exitCode === 0 && out.trim()) {
      candidates.push(...out.trim().split("\n"));
    }
  } catch {
    candidates.length = 0;
  }

  if (candidates.length === 0) {
    const glob = new Bun.Glob("**/*");
    for await (const file of glob.scan({ cwd: repoPath })) {
      candidates.push(file);
    }
  }

  const selected: string[] = [];
  for (const raw of candidates) {
    const normalized = normalizePath(raw);
    if (!normalized || hasIgnoredSegment(normalized)) continue;
    const isGoMod = posix.basename(normalized) === "go.mod";
    if (!isGoMod && !supportedExtensions.has(getExtension(normalized))) {
      continue;
    }
    selected.push(normalized);
    if (selected.length >= maxFiles) break;
  }

  return selected;
}

export async function buildRepoGraph(
  repoPath: string,
  options?: BuildRepoGraphOptions,
): Promise<RepoGraph> {
  const extractors = options?.extractors ?? DEFAULT_EXTRACTORS;
  const maxFiles = options?.maxFiles ?? 500;
  const supportedExtensions = new Set<string>();
  for (const extractor of extractors) {
    for (const ext of extractor.extensions) {
      supportedExtensions.add(ext.toLowerCase());
    }
  }

  const filePaths = await scanRepositoryFiles(
    repoPath,
    supportedExtensions,
    maxFiles,
  );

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
