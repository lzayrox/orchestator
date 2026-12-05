import type { SessionTurn } from "@orchestrator/shared";

export type ConversationContextStage =
  | "router"
  | "direct-answer"
  | "planner"
  | "single-worker";

interface StageBudget {
  maxTurns: number;
  latestTurnChars: number;
  olderTurnChars: number;
  totalChars: number;
}

const STAGE_BUDGETS: Record<ConversationContextStage, StageBudget> = {
  router: {
    maxTurns: 3,
    latestTurnChars: 900,
    olderTurnChars: 450,
    totalChars: 2_000,
  },
  "direct-answer": {
    maxTurns: 5,
    latestTurnChars: 3_500,
    olderTurnChars: 1_200,
    totalChars: 8_000,
  },
  planner: {
    maxTurns: 5,
    latestTurnChars: 6_000,
    olderTurnChars: 1_500,
    totalChars: 12_000,
  },
  "single-worker": {
    maxTurns: 5,
    latestTurnChars: 3_500,
    olderTurnChars: 1_200,
    totalChars: 8_000,
  },
};

function truncateText(text: string, maxChars: number): string {
  const cleaned = text.trim();
  if (cleaned.length <= maxChars) return cleaned;
  const suffix = "\n...[truncated]";
  const limit = Math.max(0, maxChars - suffix.length);
  return `${cleaned.slice(0, limit).trimEnd()}${suffix}`;
}

export function extractTurnOutcome(turn: SessionTurn): {
  summary: string;
  changedFiles: string[];
} {
  const result = turn.result;

  if (result?.strategy === "direct-answer") {
    return {
      summary: result.answer.trim(),
      changedFiles: [],
    };
  }

  if (result) {
    const changedFiles = result.changedFiles ?? [];
    const synthesisTask = turn.plan?.subtasks.find(
      (subtask) => subtask.kind === "synthesis",
    );
    const synthesisId =
      synthesisTask?.id ??
      Object.keys(result.results).find((taskId) =>
        taskId.startsWith("synthesis-"),
      );

    if (synthesisId) {
      const synthOutput = result.results[synthesisId];
      if (synthOutput?.success && synthOutput.summary.trim()) {
        return {
          summary: synthOutput.summary.trim(),
          changedFiles,
        };
      }
    }

    const sections = Object.entries(result.results)
      .map(([taskId, output]) => {
        const text = output.summary?.trim() || output.error?.trim();
        if (!text) return null;
        return `- ${taskId}: ${text}`;
      })
      .filter((entry): entry is string => entry !== null);

    if (sections.length > 0) {
      return {
        summary: sections.join("\n"),
        changedFiles,
      };
    }
  }

  if (turn.errorMessage) {
    return {
      summary: `Failed: ${turn.errorMessage}`,
      changedFiles: [],
    };
  }

  return {
    summary: "",
    changedFiles: [],
  };
}

export function buildConversationContext(
  turns: readonly SessionTurn[],
  stage: ConversationContextStage,
): string | undefined {
  const finished = turns.filter((turn) => turn.status !== "running");
  if (finished.length === 0) return undefined;

  const budget = STAGE_BUDGETS[stage];
  const recent = finished.slice(-budget.maxTurns);

  const blocksNewestFirst: string[] = [];
  let usedChars = 0;

  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const turn = recent[i]!;
    const isLatest = i === recent.length - 1;
    const perTurnLimit = isLatest
      ? budget.latestTurnChars
      : budget.olderTurnChars;
    const remaining = budget.totalChars - usedChars;
    if (remaining <= 120) break;

    const { summary, changedFiles } = extractTurnOutcome(turn);
    const goalLine = `User: ${truncateText(turn.userGoal, Math.min(400, Math.floor(perTurnLimit * 0.35)))}`;
    const filesLine =
      changedFiles.length > 0
        ? `Changed files: ${changedFiles.slice(0, 20).join(", ")}`
        : null;
    const header = `### Turn ${turn.turnIndex} (${turn.strategy ?? turn.status})`;
    const overhead =
      header.length +
      goalLine.length +
      (filesLine ? filesLine.length + 1 : 0) +
      24;
    const summaryBudget = Math.max(
      0,
      Math.min(perTurnLimit, remaining) - overhead,
    );

    const lines = [header, goalLine];
    if (filesLine) lines.push(filesLine);
    if (summary && summaryBudget > 40) {
      lines.push(`Assistant:\n${truncateText(summary, summaryBudget)}`);
    }

    const block = lines.join("\n");
    if (usedChars + block.length > budget.totalChars && blocksNewestFirst.length > 0) {
      break;
    }
    blocksNewestFirst.push(block);
    usedChars += block.length + 2;
  }

  if (blocksNewestFirst.length === 0) return undefined;

  const chronological = blocksNewestFirst.reverse().join("\n\n");
  return `[Conversation History]\n${chronological}\n[End Conversation History]`;
}

export function prependConversationContext(
  userGoal: string,
  conversationContext?: string,
): string {
  if (!conversationContext?.trim()) return userGoal;
  return `${conversationContext}\n\n[Current User Request]\n${userGoal}`;
}
