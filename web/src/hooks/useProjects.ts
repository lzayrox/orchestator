import { useCallback, useState } from "react";
import {
  STORAGE_KEYS,
  loadSavedProjects,
  normalizeProjectPath,
  persistSavedProjects,
} from "@/utils/projectPaths";

const DEFAULT_REPO_PATH = "/home/lzirox/Projects/orchestrator";

export function useProjects() {
  const [repoPath, setRepoPath] = useState<string>(
    () => localStorage.getItem(STORAGE_KEYS.repoPath) ?? DEFAULT_REPO_PATH,
  );
  const [savedProjects, setSavedProjects] =
    useState<string[]>(loadSavedProjects);

  const updateRepoPath = useCallback((next: string) => {
    const normalized = normalizeProjectPath(next);
    setRepoPath(normalized);
    try {
      localStorage.setItem(STORAGE_KEYS.repoPath, normalized);
    } catch {
      return;
    }
  }, []);

  const addProject = useCallback(
    (rawPath: string) => {
      const normalized = normalizeProjectPath(rawPath);
      if (!normalized) return;
      setSavedProjects((prev) => {
        const next = [normalized, ...prev.filter((p) => p !== normalized)];
        persistSavedProjects(next);
        return next;
      });
      updateRepoPath(normalized);
    },
    [updateRepoPath],
  );

  const removeProject = useCallback((rawPath: string) => {
    const normalized = normalizeProjectPath(rawPath);
    if (!normalized) return;
    setSavedProjects((prev) => {
      const next = prev.filter((p) => p !== normalized);
      persistSavedProjects(next);
      return next;
    });
  }, []);

  return {
    repoPath,
    updateRepoPath,
    savedProjects,
    addProject,
    removeProject,
  };
}
