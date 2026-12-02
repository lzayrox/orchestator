import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tsJsExtractor } from "../../repo-graph/extractors/ts-js.extractor";
import type {
  EcosystemPlugin,
  VerificationCommand,
} from "../ecosystem.types";

interface PackageJsonShape {
  scripts?: Record<string, string>;
}

async function readPackageScripts(
  dir: string,
): Promise<Record<string, string> | null> {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const raw = await readFile(pkgPath, "utf8");
    const parsed = JSON.parse(raw) as PackageJsonShape;
    return parsed.scripts ?? {};
  } catch {
    return null;
  }
}

function detectJsPackageManager(repoPath: string): string | null {
  if (
    (existsSync(join(repoPath, "bun.lock")) ||
      existsSync(join(repoPath, "bun.lockb"))) &&
    Bun.which("bun")
  ) {
    return "bun";
  }
  if (existsSync(join(repoPath, "pnpm-lock.yaml")) && Bun.which("pnpm")) {
    return "pnpm";
  }
  if (existsSync(join(repoPath, "package-lock.json")) && Bun.which("npm")) {
    return "npm";
  }
  if (Bun.which("bun")) return "bun";
  if (Bun.which("npm")) return "npm";
  return null;
}

export const tsJsPlugin: EcosystemPlugin = {
  id: "ts-js",
  manifestFiles: ["package.json", "tsconfig.json"],
  extensions: tsJsExtractor.extensions,
  ignoredDirs: ["node_modules", "dist", ".next", "build", "coverage"],
  extractor: tsJsExtractor,

  async detect(repoPath: string): Promise<boolean> {
    if (existsSync(join(repoPath, "package.json"))) return true;
    try {
      const entries = await readdir(repoPath, { withFileTypes: true });
      return entries.some(
        (e) =>
          (e.isFile() && /\.(ts|tsx|js|jsx|mts|mjs)$/.test(e.name)) ||
          (e.isDirectory() &&
            !e.name.startsWith(".") &&
            e.name !== "node_modules" &&
            existsSync(join(repoPath, e.name, "package.json"))),
      );
    } catch {
      return false;
    }
  },

  async detectVerificationCommands(
    repoPath: string,
  ): Promise<VerificationCommand[]> {
    const pm = detectJsPackageManager(repoPath);
    if (!pm) return [];

    const commands: VerificationCommand[] = [];
    const rootScripts = await readPackageScripts(repoPath);

    if (rootScripts) {
      if (rootScripts.typecheck) {
        commands.push({
          label: `${pm} run typecheck`,
          cwd: repoPath,
          cmd: [pm, "run", "typecheck"],
          ecosystem: "ts-js",
        });
      }
      if (rootScripts.test) {
        commands.push({
          label: `${pm} run test`,
          cwd: repoPath,
          cmd: [pm, "run", "test"],
          ecosystem: "ts-js",
        });
      }
    }

    if (commands.length > 0) {
      return commands;
    }

    try {
      const entries = await readdir(repoPath, { withFileTypes: true });
      const hasRootTests = entries.some(
        (e) =>
          e.isFile() &&
          (e.name.endsWith(".test.ts") || e.name.endsWith(".spec.ts")),
      );
      if (hasRootTests && pm === "bun") {
        commands.push({
          label: "bun test",
          cwd: repoPath,
          cmd: ["bun", "test"],
          ecosystem: "ts-js",
        });
      }

      for (const entry of entries) {
        if (
          !entry.isDirectory() ||
          entry.name.startsWith(".") ||
          entry.name === "node_modules" ||
          entry.name === "dist"
        ) {
          continue;
        }
        const subDir = join(repoPath, entry.name);
        const subScripts = await readPackageScripts(subDir);
        if (!subScripts) continue;

        const hasSubDeps =
          existsSync(join(subDir, "node_modules")) ||
          existsSync(join(repoPath, "node_modules"));
        if (subScripts.typecheck && hasSubDeps) {
          commands.push({
            label: `${entry.name}: typecheck`,
            cwd: subDir,
            cmd: [pm, "run", "typecheck"],
            ecosystem: "ts-js",
          });
        }
        if (subScripts.test && hasSubDeps) {
          commands.push({
            label: `${entry.name}: test`,
            cwd: subDir,
            cmd: [pm, "run", "test"],
            ecosystem: "ts-js",
          });
        }
      }
    } catch {
      return commands;
    }

    return commands;
  },
};
