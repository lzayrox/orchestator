import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { resolveSafePath } from "../providers/tools/safe-path";

export const ProjectVerifyCommandSchema = z.object({
  label: z.string().min(1).max(80),
  cmd: z.array(z.string().min(1)).min(1),
  cwd: z.string().min(1).optional(),
});

export const ProjectConfigSchema = z.object({
  ecosystems: z.array(z.enum(["ts-js", "python", "rust", "go"])).optional(),
  ignore: z.array(z.string().min(1)).optional(),
  verify: z.array(ProjectVerifyCommandSchema).optional(),
});

export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;

export const PROJECT_CONFIG_REL_PATH = ".orchestrator/config.json";

export async function loadProjectConfig(
  repoPath: string,
): Promise<ProjectConfig | null> {
  const configPath = join(repoPath, PROJECT_CONFIG_REL_PATH);
  if (!existsSync(configPath)) return null;

  try {
    const raw = await readFile(configPath, "utf8");
    const parsed = ProjectConfigSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      console.warn(
        `[project-ecosystem] Invalid ${PROJECT_CONFIG_REL_PATH}:`,
        z.treeifyError(parsed.error),
      );
      return null;
    }
    return parsed.data;
  } catch (err) {
    console.warn(
      `[project-ecosystem] Failed to read ${PROJECT_CONFIG_REL_PATH}:`,
      err,
    );
    return null;
  }
}

export function resolveConfigCommandCwd(
  repoPath: string,
  relCwd?: string,
): string | null {
  if (!relCwd) return repoPath;
  try {
    return resolveSafePath(repoPath, relCwd);
  } catch {
    return null;
  }
}
