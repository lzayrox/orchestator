import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import type { WorkspaceOptions } from "../../orchestrator/application/orchestrator.ports";

export type { WorkspaceOptions };

export interface TaskWorkspace {
  path: string;
  strategyId: string;
  branchName?: string;
  hasChanges?: () => Promise<boolean>;
  mergeBack?: () => Promise<void>;
  cleanup: () => Promise<void>;
}

export interface WorkspaceStrategy {
  readonly id: string;
  supports(repoPath: string, options?: WorkspaceOptions): Promise<boolean>;
  create(repoPath: string, taskId: string): Promise<TaskWorkspace>;
}

const EXCLUDED_DIRS = new Set(["node_modules", ".git"]);

export function sanitizeSlug(value: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  return cleaned || "task";
}

export async function runGit(
  args: string[],
  cwd: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

export function formatCommandFailure(
  action: string,
  result: { exitCode: number; stdout: string; stderr: string },
): string {
  const detail = result.stderr.trim() || result.stdout.trim();
  return detail
    ? `${action}: ${detail}`
    : `${action}: exit code ${result.exitCode}`;
}

export async function hashFileIfExists(filePath: string): Promise<string | null> {
  try {
    const content = await readFile(filePath);
    return createHash("sha256").update(content).digest("hex");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

export async function snapshotDirectory(
  rootDir: string,
  currentDir: string = rootDir,
  acc: Map<string, string> = new Map(),
): Promise<Map<string, string>> {
  const entries = await readdir(currentDir, { withFileTypes: true });

  for (const entry of entries) {
    if (EXCLUDED_DIRS.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await snapshotDirectory(rootDir, fullPath, acc);
    } else if (entry.isFile()) {
      const rel = relative(rootDir, fullPath).split(sep).join("/");
      const content = await readFile(fullPath);
      acc.set(rel, createHash("sha256").update(content).digest("hex"));
    }
  }

  return acc;
}

export function shouldCopyEntry(repoPath: string, src: string): boolean {
  const rel = relative(repoPath, src);
  if (!rel) return true;
  return !rel.split(sep).some((segment) => EXCLUDED_DIRS.has(segment));
}

export interface TempCopyDelta {
  createdOrModified: string[];
  deleted: string[];
  after: Map<string, string>;
}

export async function computeTempCopyDelta(
  tempPath: string,
  baseline: Map<string, string>,
): Promise<TempCopyDelta> {
  const after = await snapshotDirectory(tempPath);
  const createdOrModified: string[] = [];
  const deleted: string[] = [];

  for (const [rel, afterHash] of after.entries()) {
    if (baseline.get(rel) !== afterHash) {
      createdOrModified.push(rel);
    }
  }

  for (const rel of baseline.keys()) {
    if (!after.has(rel)) {
      deleted.push(rel);
    }
  }

  return { createdOrModified, deleted, after };
}

export async function mergeTempCopyDelta(
  repoPath: string,
  tempPath: string,
  baseline: Map<string, string>,
): Promise<string[]> {
  const { createdOrModified, deleted, after } = await computeTempCopyDelta(
    tempPath,
    baseline,
  );

  if (createdOrModified.length === 0 && deleted.length === 0) {
    return [];
  }

  const conflicts: string[] = [];

  for (const rel of createdOrModified) {
    const destHash = await hashFileIfExists(join(repoPath, rel));
    const baseHash = baseline.get(rel) ?? null;
    const afterHash = after.get(rel) ?? null;
    if (destHash !== baseHash && destHash !== afterHash) {
      conflicts.push(rel);
    }
  }

  for (const rel of deleted) {
    const destHash = await hashFileIfExists(join(repoPath, rel));
    const baseHash = baseline.get(rel) ?? null;
    if (destHash !== null && destHash !== baseHash) {
      conflicts.push(rel);
    }
  }

  if (conflicts.length > 0) {
    throw new Error(
      `Temp copy merge conflict on ${conflicts.join(", ")} (changes preserved at ${tempPath})`,
    );
  }

  for (const rel of createdOrModified) {
    const destPath = join(repoPath, rel);
    await mkdir(dirname(destPath), { recursive: true });
    await cp(join(tempPath, rel), destPath, { force: true });
  }

  for (const rel of deleted) {
    await rm(join(repoPath, rel), { force: true });
  }

  return [...createdOrModified, ...deleted].sort();
}

export class GitWorktreeStrategy implements WorkspaceStrategy {
  readonly id = "git-worktree";

  async supports(repoPath: string): Promise<boolean> {
    const res = await runGit(["rev-parse", "--verify", "HEAD"], repoPath);
    return res.exitCode === 0;
  }

  async create(repoPath: string, taskId: string): Promise<TaskWorkspace> {
    const safeTaskId = sanitizeSlug(taskId);
    const slug = `${safeTaskId}-${Date.now()}`;
    const branchName = `orch/${slug}`;
    const worktreePath = join(tmpdir(), `orch-wt-${slug}`);

    const baseCheck = await runGit(["rev-parse", "HEAD"], repoPath);
    const baseCommit = baseCheck.exitCode === 0 ? baseCheck.stdout.trim() : "";

    const created = await runGit(
      ["worktree", "add", "-b", branchName, worktreePath, "HEAD"],
      repoPath,
    );

    if (created.exitCode !== 0) {
      throw new Error(
        formatCommandFailure("Failed to create git worktree", created),
      );
    }

    return {
      path: worktreePath,
      strategyId: this.id,
      branchName,
      hasChanges: async () => {
        const status = await runGit(["status", "--porcelain"], worktreePath);
        if (status.exitCode === 0 && status.stdout.trim().length > 0) {
          return true;
        }
        if (baseCommit) {
          const commits = await runGit(
            ["diff", "--name-only", `${baseCommit}..HEAD`],
            worktreePath,
          );
          if (commits.exitCode === 0 && commits.stdout.trim().length > 0) {
            return true;
          }
        }
        return false;
      },
      mergeBack: async () => {
        const added = await runGit(["add", "-A"], worktreePath);
        if (added.exitCode !== 0) {
          throw new Error(
            formatCommandFailure(
              `Failed to stage changes in ${worktreePath} (${branchName})`,
              added,
            ),
          );
        }

        const stagedDiff = await runGit(
          ["diff", "--cached", "--quiet"],
          worktreePath,
        );
        if (stagedDiff.exitCode === 0) {
          return;
        }
        if (stagedDiff.exitCode !== 1) {
          throw new Error(
            formatCommandFailure(
              `Failed to inspect staged changes in ${worktreePath} (${branchName})`,
              stagedDiff,
            ),
          );
        }

        const committed = await runGit(
          ["commit", "-m", `chore(orch): ${safeTaskId}`],
          worktreePath,
        );
        if (committed.exitCode !== 0) {
          throw new Error(
            formatCommandFailure(
              `Failed to commit changes in ${worktreePath} (${branchName})`,
              committed,
            ),
          );
        }

        const merged = await runGit(
          ["merge", "--no-ff", branchName, "-m", `Merge ${branchName}`],
          repoPath,
        );

        if (merged.exitCode !== 0) {
          await runGit(["merge", "--abort"], repoPath);
          throw new Error(
            formatCommandFailure(
              `Merge conflict on ${branchName} (changes preserved at ${worktreePath})`,
              merged,
            ),
          );
        }
      },
      cleanup: async () => {
        await runGit(["worktree", "remove", "--force", worktreePath], repoPath);
        await runGit(["branch", "-D", branchName], repoPath);
      },
    };
  }
}

export class TempCopyStrategy implements WorkspaceStrategy {
  readonly id = "temp-copy";

  async supports(
    _repoPath: string,
    options?: WorkspaceOptions,
  ): Promise<boolean> {
    return Boolean(options?.isolateWithoutGit);
  }

  async create(repoPath: string, taskId: string): Promise<TaskWorkspace> {
    const safeTaskId = sanitizeSlug(taskId);
    const tempPath = join(tmpdir(), `orch-dir-${safeTaskId}-${Date.now()}`);
    await mkdir(tempPath, { recursive: true });
    await cp(repoPath, tempPath, {
      recursive: true,
      filter: (src) => shouldCopyEntry(repoPath, src),
    });
    const baseline = await snapshotDirectory(tempPath);

    return {
      path: tempPath,
      strategyId: this.id,
      hasChanges: async () => {
        const delta = await computeTempCopyDelta(tempPath, baseline);
        return delta.createdOrModified.length > 0 || delta.deleted.length > 0;
      },
      mergeBack: async () => {
        await mergeTempCopyDelta(repoPath, tempPath, baseline);
      },
      cleanup: async () => {
        await rm(tempPath, { recursive: true, force: true });
      },
    };
  }
}

export class DirectWorkspaceStrategy implements WorkspaceStrategy {
  readonly id = "direct";

  async supports(): Promise<boolean> {
    return true;
  }

  async create(repoPath: string): Promise<TaskWorkspace> {
    return {
      path: repoPath,
      strategyId: this.id,
      cleanup: async () => {},
    };
  }
}

export class WorkspaceManager {
  private strategies: WorkspaceStrategy[] = [
    new GitWorktreeStrategy(),
    new TempCopyStrategy(),
    new DirectWorkspaceStrategy(),
  ];

  register(strategy: WorkspaceStrategy): this {
    this.strategies.unshift(strategy);
    return this;
  }

  async create(
    repoPath: string,
    taskId: string,
    options?: WorkspaceOptions,
  ): Promise<TaskWorkspace> {
    if (options?.preferredStrategy) {
      const preferred = this.strategies.find(
        (s) => s.id === options.preferredStrategy,
      );
      if (preferred && (await preferred.supports(repoPath, options))) {
        return preferred.create(repoPath, taskId);
      }
    }

    for (const strategy of this.strategies) {
      if (await strategy.supports(repoPath, options)) {
        return strategy.create(repoPath, taskId);
      }
    }

    throw new Error(`No compatible WorkspaceStrategy found for ${repoPath}`);
  }
}

export const workspaceManager = new WorkspaceManager();
