import type {
  FormatNeighborhoodOptions,
  RepoGraph,
} from "./repo-graph.types";

function normalizeTargetPath(filePath: string): string {
  return filePath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function truncateList(items: string[], limit: number): string[] {
  if (items.length <= limit) return items;
  return [...items.slice(0, limit), `... (+${items.length - limit} more)`];
}

export function formatNeighborhood(
  graph: RepoGraph,
  targetFiles: string[],
  options?: FormatNeighborhoodOptions,
): string {
  const maxNeighbors = options?.maxNeighborsPerFile ?? 12;
  const uniqueTargets = [...new Set(targetFiles.map(normalizeTargetPath))].filter(
    (path) => path && graph.nodes.has(path),
  );

  if (uniqueTargets.length === 0) return "";

  const sections: string[] = [];

  for (const filePath of uniqueTargets) {
    const node = graph.nodes.get(filePath);
    if (!node) continue;

    const lines: string[] = [`- ${node.path}`];

    if (node.importedBy.length > 0) {
      lines.push(
        `  importedBy: ${truncateList(node.importedBy, maxNeighbors).join(", ")}`,
      );
    }

    const directCallers = new Set<string>(node.importedBy);
    const upstreamCallers: string[] = [];
    for (const callerPath of node.importedBy) {
      const callerNode = graph.nodes.get(callerPath);
      if (!callerNode) continue;
      for (const grandCaller of callerNode.importedBy) {
        if (
          grandCaller !== node.path &&
          !directCallers.has(grandCaller) &&
          !upstreamCallers.includes(grandCaller)
        ) {
          upstreamCallers.push(grandCaller);
        }
      }
    }

    if (upstreamCallers.length > 0) {
      lines.push(
        `  upstreamCallers: ${truncateList(upstreamCallers, maxNeighbors).join(", ")}`,
      );
    }

    if (node.imports.length > 0) {
      lines.push(
        `  imports: ${truncateList(node.imports, maxNeighbors).join(", ")}`,
      );
    }

    const relatedSymbols = new Set<string>(node.exports);
    for (const importedPath of node.imports) {
      const importedNode = graph.nodes.get(importedPath);
      if (!importedNode) continue;
      for (const sym of importedNode.exports) {
        relatedSymbols.add(sym);
      }
    }

    const implEntries: string[] = [];
    for (const sym of relatedSymbols) {
      const implFiles = graph.implementationsByInterface.get(sym);
      if (!implFiles || implFiles.length === 0) continue;
      const otherImpls = implFiles.filter((f) => f !== node.path);
      if (otherImpls.length === 0) continue;
      implEntries.push(
        `${sym} -> ${truncateList(otherImpls, maxNeighbors).join(", ")}`,
      );
    }

    if (implEntries.length > 0) {
      lines.push(`  implementations: ${implEntries.join(" | ")}`);
    }

    sections.push(lines.join("\n"));
  }

  return [
    "[Repository Dependency Graph (1-hop neighborhood + 2-hop callers)]",
    "Verify callers (importedBy, upstreamCallers) and interface implementations before reporting missing error handling, unclosed sessions, or unused code.",
    ...sections,
  ].join("\n");
}
