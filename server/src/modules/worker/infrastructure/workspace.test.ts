import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitWorktreeStrategy } from "./workspace";
import { runVerificationSuite } from "./verify-repair";
import { CliWorkerAdapter } from "../../providers/adapters/cli.adapter";

async function execGit(args: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    const stderr = await new Response(proc.stderr).text();
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
}

describe("GitWorktreeStrategy validation and CliWorkerAdapter stderr streaming", () => {
  let repoDir: string;

  beforeEach(async () => {
    repoDir = await mkdtemp(join(tmpdir(), "orch-git-wt-"));
    await execGit(["init"], repoDir);
    await execGit(["config", "user.email", "test@orchestrator.local"], repoDir);
    await execGit(["config", "user.name", "Orchestrator Test"], repoDir);
    await writeFile(join(repoDir, "readme.txt"), "hello\n");
    await execGit(["add", "-A"], repoDir);
    await execGit(["commit", "-m", "initial"], repoDir);
  });

  afterEach(async () => {
    await rm(repoDir, { recursive: true, force: true });
  });

  test("fails explicitly and preserves worktree when git commit fails", async () => {
    const hooksDir = join(repoDir, ".git", "hooks");
    await mkdir(hooksDir, { recursive: true });
    const hookPath = join(hooksDir, "pre-commit");
    await writeFile(hookPath, "#!/bin/sh\necho 'hook rejected' >&2\nexit 1\n");
    await chmod(hookPath, 0o755);

    const strategy = new GitWorktreeStrategy();
    const ws = await strategy.create(repoDir, "commit-fail-task");

    try {
      await writeFile(join(ws.path, "readme.txt"), "modified\n");
      await expect(ws.mergeBack!()).rejects.toThrow("Failed to commit changes");
      expect(await readFile(join(ws.path, "readme.txt"), "utf8")).toBe(
        "modified\n",
      );
      expect(await readFile(join(repoDir, "readme.txt"), "utf8")).toBe(
        "hello\n",
      );
    } finally {
      await ws.cleanup();
    }
  });

  test("streams stderr to onProgress and keeps stderr tail on timeout", async () => {
    const adapter = new CliWorkerAdapter({
      id: "test:cli-stderr",
      group: "test",
      model: "cli-stderr",
      binary: process.execPath,
      buildArgs: () => [
        "-e",
        'console.error("step-1 working"); setTimeout(() => console.log("late"), 5000);',
      ],
      capabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: true,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 1,
        roles: ["code"],
        strengthTier: "fast",
      },
    });

    const chunks: string[] = [];
    const output = await adapter.executeTask(
      {
        taskId: "t-stderr",
        instruction: "test",
        targetFiles: [],
        mode: "write",
        worktreePath: repoDir,
        timeoutMs: 250,
      },
      (entry) => chunks.push(`[${entry.type.toUpperCase()}]: ${entry.text}\n`),
    );

    const fullLog = chunks.join("");
    expect(output.success).toBe(false);
    expect(output.error).toBe("TIMEOUT_EXCEEDED (250ms)");
    expect(fullLog).toContain("step-1 working");
    expect(fullLog).toContain("timeout reached (250ms)");
    expect(output.summary).toContain("step-1 working");
  });

  test("runVerificationSuite fails explicitly on invalid package.json instead of returning null", async () => {
    await Bun.write(
      join(repoDir, "package.json"),
      '{\n  "name": "broken"\n  "scripts": { "test": "bun test" }\n}\n',
    );

    const suite = await runVerificationSuite(repoDir);
    expect(suite).not.toBeNull();
    expect(suite?.passed).toBe(false);
    expect(suite?.summary).toContain("Invalid JSON in package.json");
  });
});
