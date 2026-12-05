import { join } from "node:path";
import type { ProgressCallback, WorkerAgent } from "@orchestrator/shared";
import type { VerificationCommand } from "../../project-ecosystem/ecosystem.types";
import { projectInspector } from "../../project-ecosystem/project-inspector";
import { registry } from "../../providers/registry";
import { selectBestWorker } from "../../providers/domain/worker-scoring";
import { isIgnoredRepoFile } from "../../providers/tools/worktree-policy";

export type { VerificationCommand };

export interface VerificationCommandResult {
  label: string;
  passed: boolean;
  exitCode: number;
  output: string;
}

export interface VerificationSuiteResult {
  commandsRun: VerificationCommandResult[];
  passed: boolean;
  summary: string;
}

const VERIFY_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_CHARS = 4_000;
const CLI_HELP_BANNER_RE =
  /Bun is a fast JavaScript runtime|Usage:\s*bun\s+<command>/i;

function isCliHelpOutput(output: string): boolean {
  return CLI_HELP_BANNER_RE.test(output);
}

export async function detectVerificationCommands(
  repoPath: string,
): Promise<VerificationCommand[]> {
  return projectInspector.detectVerificationCommands(repoPath);
}

async function runSingleCommand(
  command: VerificationCommand,
  signal?: AbortSignal,
): Promise<VerificationCommandResult> {
  if (signal?.aborted) {
    return {
      label: command.label,
      passed: false,
      exitCode: -1,
      output: "Verification aborted.",
    };
  }

  let proc: ReturnType<typeof Bun.spawn> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let aborted = false;

  const terminateProcess = () => {
    if (!proc) return;
    try {
      proc.kill("SIGTERM");
    } catch {}
    killTimer = setTimeout(() => {
      try {
        proc?.kill("SIGKILL");
      } catch {}
    }, 2_000);
  };

  let resolveInterrupt: ((result: VerificationCommandResult) => void) | undefined;
  const interruptPromise = new Promise<VerificationCommandResult>((resolve) => {
    resolveInterrupt = resolve;
  });

  const onAbort = () => {
    aborted = true;
    terminateProcess();
    resolveInterrupt?.({
      label: command.label,
      passed: false,
      exitCode: -1,
      output: "Verification aborted.",
    });
  };

  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    proc = Bun.spawn(command.cmd, {
      cwd: command.cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });

    timer = setTimeout(() => {
      timedOut = true;
      terminateProcess();
      resolveInterrupt?.({
        label: command.label,
        passed: false,
        exitCode: -1,
        output: `Timed out after ${VERIFY_TIMEOUT_MS}ms (possible hanging or recursive script).`,
      });
    }, VERIFY_TIMEOUT_MS);

    const completionPromise = (async (): Promise<VerificationCommandResult> => {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc!.stdout as ReadableStream).text(),
        new Response(proc!.stderr as ReadableStream).text(),
        proc!.exited,
      ]);

      const combined = [stderr.trim(), stdout.trim()]
        .filter(Boolean)
        .join("\n")
        .slice(-MAX_OUTPUT_CHARS);

      if (aborted) {
        return {
          label: command.label,
          passed: false,
          exitCode: -1,
          output: "Verification aborted.",
        };
      }

      if (timedOut) {
        return {
          label: command.label,
          passed: false,
          exitCode: -1,
          output: `Timed out after ${VERIFY_TIMEOUT_MS}ms.\n${combined}`,
        };
      }

      if (exitCode === 0 && isCliHelpOutput(combined)) {
        return {
          label: command.label,
          passed: false,
          exitCode: 1,
          output: `Command printed CLI help instead of running verification checks.\n${combined}`,
        };
      }

      return {
        label: command.label,
        passed: exitCode === 0,
        exitCode,
        output: combined,
      };
    })();

    return await Promise.race([completionPromise, interruptPromise]);
  } catch (err) {
    return {
      label: command.label,
      passed: false,
      exitCode: -1,
      output: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (killTimer) clearTimeout(killTimer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function validatePackageJsonFiles(
  repoPath: string,
): Promise<VerificationCommandResult[]> {
  const failures: VerificationCommandResult[] = [];
  const glob = new Bun.Glob("**/package.json");
  try {
    for await (const relPath of glob.scan({ cwd: repoPath, onlyFiles: true })) {
      if (isIgnoredRepoFile(relPath)) continue;
      const fullPath = join(repoPath, relPath);
      try {
        const raw = await Bun.file(fullPath).text();
        JSON.parse(raw);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failures.push({
          label: `${relPath} syntax`,
          passed: false,
          exitCode: 1,
          output: `Invalid JSON in ${relPath}: ${message}`,
        });
      }
    }
  } catch {
    return failures;
  }
  return failures;
}

export async function runVerificationSuite(
  repoPath: string,
  signal?: AbortSignal,
  onProgress?: ProgressCallback,
): Promise<VerificationSuiteResult | null> {
  const manifestFailures = await validatePackageJsonFiles(repoPath);
  if (manifestFailures.length > 0) {
    for (const failure of manifestFailures) {
      onProgress?.({
        type: "error",
        text: `FAIL (${failure.exitCode}): ${failure.label}`,
      });
    }
    const summary = manifestFailures
      .map(
        (r) =>
          `- FAIL \`${r.label}\` (exit ${r.exitCode}):\n\`\`\`\n${r.output}\n\`\`\``,
      )
      .join("\n\n");
    return {
      commandsRun: manifestFailures,
      passed: false,
      summary,
    };
  }

  const commands = await detectVerificationCommands(repoPath);
  if (commands.length === 0) return null;

  const results: VerificationCommandResult[] = [];

  for (const command of commands) {
    if (signal?.aborted) break;
    onProgress?.({
      type: "tool",
      text: `Verifying: ${command.label}`,
    });
    const result = await runSingleCommand(command, signal);
    results.push(result);
    onProgress?.({
      type: result.passed ? "info" : "error",
      text: result.passed
        ? `PASS: ${command.label}`
        : `FAIL (${result.exitCode}): ${command.label}`,
    });
  }

  const passed = results.length > 0 && results.every((r) => r.passed);
  const summary = results
    .map((r) =>
      r.passed
        ? `- PASS \`${r.label}\``
        : `- FAIL \`${r.label}\` (exit ${r.exitCode}):\n\`\`\`\n${r.output}\n\`\`\``,
    )
    .join("\n\n");

  return {
    commandsRun: results,
    passed,
    summary,
  };
}

export async function selectNativeCodeWorker(
  excludeId?: string,
): Promise<WorkerAgent | null> {
  const providers = await registry.listAll();
  const candidates = providers.filter(
    (p) =>
      p.available &&
      p.capabilities.canWork &&
      p.capabilities.editsFilesNatively &&
      p.capabilities.roles.includes("code") &&
      p.id !== excludeId,
  );
  const preferred = candidates[0];
  if (!preferred) return null;
  const agent = registry.get(preferred.id);
  if (
    agent &&
    "executeTask" in agent &&
    typeof agent.executeTask === "function"
  ) {
    return agent as WorkerAgent;
  }
  return null;
}

export async function selectSynthesisWorkerId(
  complexity: "low" | "medium" | "high" = "medium",
): Promise<string | null> {
  const providers = await registry.listAll();
  const available = providers.filter(
    (p) => p.available && p.capabilities.canWork,
  );
  const best = selectBestWorker(available, {
    taskKind: "synthesis",
    complexity,
  });
  return best?.id ?? null;
}
