import { existsSync } from "node:fs";
import { join } from "node:path";
import { pythonExtractor } from "../../repo-graph/extractors/python.extractor";
import type {
  EcosystemPlugin,
  VerificationCommand,
} from "../ecosystem.types";

const PYTHON_MANIFESTS = [
  "pyproject.toml",
  "pytest.ini",
  "setup.py",
  "requirements.txt",
] as const;

export const pythonPlugin: EcosystemPlugin = {
  id: "python",
  manifestFiles: PYTHON_MANIFESTS,
  extensions: pythonExtractor.extensions,
  ignoredDirs: ["__pycache__", ".venv", "venv", ".pytest_cache", ".mypy_cache"],
  extractor: pythonExtractor,

  async detect(repoPath: string): Promise<boolean> {
    return PYTHON_MANIFESTS.some((file) => existsSync(join(repoPath, file)));
  },

  async detectVerificationCommands(
    repoPath: string,
  ): Promise<VerificationCommand[]> {
    const hasManifest = PYTHON_MANIFESTS.some((file) =>
      existsSync(join(repoPath, file)),
    );
    if (!hasManifest) return [];

    if (Bun.which("pytest")) {
      return [
        {
          label: "pytest",
          cwd: repoPath,
          cmd: ["pytest"],
          ecosystem: "python",
        },
      ];
    }
    return [];
  },
};
