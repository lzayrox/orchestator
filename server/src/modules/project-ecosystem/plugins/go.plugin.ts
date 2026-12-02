import { existsSync } from "node:fs";
import { join } from "node:path";
import { goExtractor } from "../../repo-graph/extractors/go.extractor";
import type {
  EcosystemPlugin,
  VerificationCommand,
} from "../ecosystem.types";

export const goPlugin: EcosystemPlugin = {
  id: "go",
  manifestFiles: ["go.mod"],
  extensions: goExtractor.extensions,
  ignoredDirs: ["vendor"],
  extractor: goExtractor,

  async detect(repoPath: string): Promise<boolean> {
    return existsSync(join(repoPath, "go.mod"));
  },

  async detectVerificationCommands(
    repoPath: string,
  ): Promise<VerificationCommand[]> {
    if (!existsSync(join(repoPath, "go.mod")) || !Bun.which("go")) {
      return [];
    }
    return [
      {
        label: "go test ./...",
        cwd: repoPath,
        cmd: ["go", "test", "./..."],
        ecosystem: "go",
      },
    ];
  },
};
