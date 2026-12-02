import { existsSync } from "node:fs";
import { join } from "node:path";
import { rustExtractor } from "../../repo-graph/extractors/rust.extractor";
import type {
  EcosystemPlugin,
  VerificationCommand,
} from "../ecosystem.types";

export const rustPlugin: EcosystemPlugin = {
  id: "rust",
  manifestFiles: ["Cargo.toml"],
  extensions: rustExtractor.extensions,
  ignoredDirs: ["target"],
  extractor: rustExtractor,

  async detect(repoPath: string): Promise<boolean> {
    return existsSync(join(repoPath, "Cargo.toml"));
  },

  async detectVerificationCommands(
    repoPath: string,
  ): Promise<VerificationCommand[]> {
    if (!existsSync(join(repoPath, "Cargo.toml")) || !Bun.which("cargo")) {
      return [];
    }
    return [
      {
        label: "cargo test",
        cwd: repoPath,
        cmd: ["cargo", "test"],
        ecosystem: "rust",
      },
    ];
  },
};
