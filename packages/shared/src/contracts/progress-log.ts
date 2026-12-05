export type LogEntryType =
  | "think"
  | "tool"
  | "info"
  | "warn"
  | "error"
  | "output";

export interface ProgressLogEntry {
  type: LogEntryType;
  text: string;
  timestamp?: number;
  source?: string;
}

export function formatProgressLogEntry(entry: ProgressLogEntry): string {
  return `[${entry.type.toUpperCase()}]: ${entry.text}\n`;
}
