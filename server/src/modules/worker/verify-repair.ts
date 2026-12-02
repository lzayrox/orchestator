import type { ProgressCallback, WorkerAgent } from "@orchestrator/shared";
import type { VerificationCommand } from "../project-ecosystem/ecosystem.types";
import { projectInspector } from "../project-ecosystem/project-inspector";
import { registry } from "../providers/registry";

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
  let timedOut = false;

  const onAbort = () => {
    try {
      proc?.kill();
    } catch {
      return;
    }
  };

  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    proc = Bun.spawn(command.cmd, {
      cwd: command.cwd,
      stdout: "pipe",
      stderr: "pipe",
    });

    timer = setTimeout(() => {
      timedOut = true;
      try {
        proc?.kill();
      } catch {
        return;
      }
    }, VERIFY_TIMEOUT_MS);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout as ReadableStream).text(),
      new Response(proc.stderr as ReadableStream).text(),
      proc.exited,
    ]);

    const combined = [stderr.trim(), stdout.trim()]
      .filter(Boolean)
      .join("\n")
      .slice(-MAX_OUTPUT_CHARS);

    if (timedOut) {
      return {
        label: command.label,
        passed: false,
        exitCode: -1,
        output: `Timed out after ${VERIFY_TIMEOUT_MS}ms.\n${combined}`,
      };
    }

    return {
      label: command.label,
      passed: exitCode === 0,
      exitCode,
      output: combined,
    };
  } catch (err) {
    return {
      label: command.label,
      passed: false,
      exitCode: -1,
      output: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function runVerificationSuite(
  repoPath: string,
  signal?: AbortSignal,
  onProgress?: ProgressCallback,
): Promise<VerificationSuiteResult | null> {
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
