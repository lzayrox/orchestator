export const STORAGE_KEYS = {
  apiUrl: "orch.apiUrl",
  apiToken: "orch.apiToken",
  repoPath: "orch.repoPath",
  projects: "orch.projects",
} as const;

export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/\/+$/, "");
  return stripped || "/";
}

export function repoBasename(repoPath: string): string {
  const cleaned = normalizeProjectPath(repoPath);
  if (!cleaned) return "No project";
  const parts = cleaned.split("/");
  return parts[parts.length - 1] || cleaned;
}

export function loadSavedProjects(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.projects);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const normalized = normalizeProjectPath(item);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function persistSavedProjects(projects: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.projects, JSON.stringify(projects));
  } catch {
    return;
  }
}
