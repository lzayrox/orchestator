import { cp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Session,
  SessionApprovalInfo,
  SessionDiff,
} from "@orchestrator/shared";
import type {
  SessionStagingHandle,
  SessionStagingPort,
} from "../../orchestrator/application/orchestrator.ports";
import { SessionDomainError } from "../../sessions/domain/session.errors";
import {
  computeTempCopyDelta,
  formatCommandFailure,
  mergeTempCopyDelta,
  runGit,
  sanitizeSlug,
  shouldCopyEntry,
  snapshotDirectory,
} from "./workspace";

export type { SessionStagingHandle };

async function cleanupGitStaging(
  repoPath: string,
  workspacePath: string,
  branchName?: string,
): Promise<void> {
  await runGit(["worktree", "remove", "--force", workspacePath], repoPath);
  if (branchName) {
    await runGit(["branch", "-D", branchName], repoPath);
  }
}

export async function createSessionStaging(
  repoPath: string,
  sessionId: string,
): Promise<SessionStagingHandle> {
  const safeId = sanitizeSlug(sessionId.slice(0, 12));
  const slug = `session-${safeId}-${Date.now()}`;

  const headCheck = await runGit(["rev-parse", "--verify", "HEAD"], repoPath);
  if (headCheck.exitCode === 0) {
    const baseCommit = headCheck.stdout.trim();
    const branchName = `orch/${slug}`;
    const worktreePath = join(tmpdir(), `orch-session-wt-${slug}`);

    const created = await runGit(
      ["worktree", "add", "-b", branchName, worktreePath, baseCommit],
      repoPath,
    );
    if (created.exitCode !== 0) {
      throw new Error(
        formatCommandFailure("Failed to create session staging worktree", created),
      );
    }

    return {
      strategyId: "git-worktree",
      path: worktreePath,
      async inspectChanges(): Promise<SessionApprovalInfo | null> {
        const diffNames = await runGit(
          ["diff", "--name-only", `${baseCommit}..HEAD`],
          worktreePath,
        );
        if (diffNames.exitCode !== 0) {
          throw new Error(
            formatCommandFailure("Failed to inspect session changes", diffNames),
          );
        }
        const changedFiles = diffNames.stdout
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);

        if (changedFiles.length === 0) {
          return null;
        }

        return {
          strategyId: "git-worktree",
          workspacePath: worktreePath,
          branchName,
          baseCommit,
          changedFiles,
        };
      },
      async cleanup(): Promise<void> {
        await cleanupGitStaging(repoPath, worktreePath, branchName);
      },
    };
  }

  const tempPath = join(tmpdir(), `orch-session-dir-${slug}`);
  let baseline: Map<string, string>;
  try {
    await mkdir(tempPath, { recursive: true });
    await cp(repoPath, tempPath, {
      recursive: true,
      filter: (src) => shouldCopyEntry(repoPath, src),
    });
    baseline = await snapshotDirectory(tempPath);
  } catch (err) {
    await rm(tempPath, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }

  return {
    strategyId: "temp-copy",
    path: tempPath,
    async inspectChanges(): Promise<SessionApprovalInfo | null> {
      const { createdOrModified, deleted } = await computeTempCopyDelta(
        tempPath,
        baseline,
      );
      const changedFiles = [...createdOrModified, ...deleted].sort();
      if (changedFiles.length === 0) {
        return null;
      }

      return {
        strategyId: "temp-copy",
        workspacePath: tempPath,
        baselineHashes: Object.fromEntries(baseline.entries()),
        changedFiles,
      };
    },
    async cleanup(): Promise<void> {
      await rm(tempPath, { recursive: true, force: true });
    },
  };
}

function assertPendingApproval(session: Session): SessionApprovalInfo {
  if (session.status !== "awaiting_approval" || !session.approval) {
    throw new SessionDomainError(
      "NOT_AWAITING_APPROVAL",
      "Session is not awaiting approval.",
    );
  }
  return session.approval;
}

async function buildTempCopyDiff(
  repoPath: string,
  approval: SessionApprovalInfo,
): Promise<string> {
  const baseline = new Map(Object.entries(approval.baselineHashes ?? {}));
  const { createdOrModified, deleted } = await computeTempCopyDelta(
    approval.workspacePath,
    baseline,
  );
  const sections: string[] = [];

  for (const rel of createdOrModified) {
    const left = baseline.has(rel) ? join(repoPath, rel) : "/dev/null";
    const right = join(approval.workspacePath, rel);
    const diffRes = await runGit(["diff", "--no-index", "--", left, right], repoPath);
    if (diffRes.stdout.trim()) {
      sections.push(diffRes.stdout.trimEnd());
    }
  }

  for (const rel of deleted) {
    const left = join(repoPath, rel);
    const diffRes = await runGit(
      ["diff", "--no-index", "--", left, "/dev/null"],
      repoPath,
    );
    if (diffRes.stdout.trim()) {
      sections.push(diffRes.stdout.trimEnd());
    }
  }

  return sections.join("\n\n");
}

export async function getSessionDiff(session: Session): Promise<SessionDiff> {
  const approval = assertPendingApproval(session);

  if (approval.strategyId === "git-worktree") {
    const range = approval.baseCommit
      ? `${approval.baseCommit}..HEAD`
      : "HEAD~1..HEAD";
    const diffRes = await runGit(["diff", range], approval.workspacePath);
    if (diffRes.exitCode !== 0) {
      throw new SessionDomainError(
        "APPROVAL_CONFLICT",
        formatCommandFailure("Failed to generate session diff", diffRes),
      );
    }

    return {
      sessionId: session.id,
      strategyId: approval.strategyId,
      branchName: approval.branchName,
      changedFiles: approval.changedFiles,
      diff: diffRes.stdout,
    };
  }

  const diff = await buildTempCopyDiff(session.repoPath, approval);
  return {
    sessionId: session.id,
    strategyId: approval.strategyId,
    changedFiles: approval.changedFiles,
    diff,
  };
}

export async function approveSessionChanges(
  session: Session,
): Promise<{ changedFiles: string[] }> {
  const approval = assertPendingApproval(session);

  if (approval.strategyId === "git-worktree") {
    if (!approval.branchName) {
      throw new SessionDomainError(
        "APPROVAL_CONFLICT",
        "Missing staging branch name.",
      );
    }

    const merged = await runGit(
      [
        "merge",
        "--no-ff",
        approval.branchName,
        "-m",
        `Merge ${approval.branchName}`,
      ],
      session.repoPath,
    );

    if (merged.exitCode !== 0) {
      await runGit(["merge", "--abort"], session.repoPath);
      throw new SessionDomainError(
        "APPROVAL_CONFLICT",
        formatCommandFailure(
          `Merge conflict on ${approval.branchName} (changes preserved at ${approval.workspacePath})`,
          merged,
        ),
      );
    }

    await cleanupGitStaging(
      session.repoPath,
      approval.workspacePath,
      approval.branchName,
    );

    return { changedFiles: approval.changedFiles };
  }

  const baseline = new Map(Object.entries(approval.baselineHashes ?? {}));
  try {
    const changedFiles = await mergeTempCopyDelta(
      session.repoPath,
      approval.workspacePath,
      baseline,
    );
    await rm(approval.workspacePath, { recursive: true, force: true });
    return { changedFiles };
  } catch (err) {
    throw new SessionDomainError(
      "APPROVAL_CONFLICT",
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function rejectSessionChanges(session: Session): Promise<void> {
  const approval = assertPendingApproval(session);
  await cleanupSessionApproval(session.repoPath, approval);
}

export async function cleanupSessionApproval(
  repoPath: string,
  approval: SessionApprovalInfo,
): Promise<void> {
  if (approval.strategyId === "git-worktree") {
    await cleanupGitStaging(repoPath, approval.workspacePath, approval.branchName);
    return;
  }
  await rm(approval.workspacePath, { recursive: true, force: true });
}

export const sessionStagingAdapter: SessionStagingPort = {
  createStaging: createSessionStaging,
};
