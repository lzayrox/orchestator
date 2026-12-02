import type { LanguageExtractor } from "../repo-graph/repo-graph.types";

export type EcosystemId = "ts-js" | "python" | "rust" | "go";

export interface VerificationCommand {
  label: string;
  cwd: string;
  cmd: string[];
  ecosystem: EcosystemId | "custom";
}

export interface EcosystemPlugin {
  readonly id: EcosystemId;
  readonly manifestFiles: readonly string[];
  readonly extensions: readonly string[];
  readonly ignoredDirs: readonly string[];
  readonly extractor: LanguageExtractor;
  detect(repoPath: string): Promise<boolean>;
  detectVerificationCommands(repoPath: string): Promise<VerificationCommand[]>;
}

export interface ListProjectFilesOptions {
  maxFiles?: number;
  excludeLockfiles?: boolean;
}
