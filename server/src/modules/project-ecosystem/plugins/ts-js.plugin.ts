import { existsSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tsJsExtractor } from "../../repo-graph/extractors/ts-js.extractor";
import type {
  EcosystemPlugin,
  VerificationCommand,
} from "../ecosystem.types";

interface PackageJsonShape {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  workspaces?: unknown;
}

interface PackageManifest {
  scripts: Record<string, string>;
  hasDependencies: boolean;
  hasWorkspaces: boolean;
}

async function readPackageManifest(
  dir: string,
): Promise<PackageManifest | null> {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const raw = await readFile(pkgPath, "utf8");
    const parsed = JSON.parse(raw) as PackageJsonShape;
    const hasDependencies =
      Object.keys(parsed.dependencies ?? {}).length > 0 ||
      Object.keys(parsed.devDependencies ?? {}).length > 0;
    const hasWorkspaces =
      Array.isArray(parsed.workspaces)
        ? parsed.workspaces.length > 0
        : Boolean(parsed.workspaces);
    return {
      scripts: parsed.scripts ?? {},
      hasDependencies,
      hasWorkspaces,
    };
  } catch {
    return null;
  }
}

function needsDependencyInstall(
  dir: string,
  sharedNodeModulesDir?: string,
): boolean {
  const pkgPath = join(dir, "package.json");
  const localModules = join(dir, "node_modules");
  const sharedModules = sharedNodeModulesDir
    ? join(sharedNodeModulesDir, "node_modules")
    : undefined;
  const activeModules = existsSync(localModules)
    ? localModules
    : sharedModules && existsSync(sharedModules)
      ? sharedModules
      : null;

  if (!activeModules) return true;
  try {
    return statSync(pkgPath).mtimeMs > statSync(activeModules).mtimeMs;
  } catch {
    return false;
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
    const rootManifest = await readPackageManifest(repoPath);
    const hasRootNodeModules = existsSync(join(repoPath, "node_modules"));
    let installedDirs = new Set<string>();

    if (
      rootManifest &&
      (rootManifest.hasDependencies || rootManifest.hasWorkspaces) &&
      needsDependencyInstall(repoPath)
    ) {
      commands.push({
        label: `${pm} install`,
        cwd: repoPath,
        cmd: [pm, "install"],
        ecosystem: "ts-js",
      });
      installedDirs.add(repoPath);
    }

    const subEntries: Array<{ name: string; dir: string; manifest: PackageManifest }> = [];
    try {
      const entries = await readdir(repoPath, { withFileTypes: true });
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
        const subManifest = await readPackageManifest(subDir);
        if (!subManifest) continue;
        subEntries.push({ name: entry.name, dir: subDir, manifest: subManifest });
      }
    } catch {
      subEntries.length = 0;
    }

    if (!rootManifest?.hasWorkspaces) {
      for (const sub of subEntries) {
        if (
          sub.manifest.hasDependencies &&
          needsDependencyInstall(sub.dir, repoPath)
        ) {
          commands.push({
            label: `${sub.name}: ${pm} install`,
            cwd: sub.dir,
            cmd: [pm, "install"],
            ecosystem: "ts-js",
          });
          installedDirs.add(sub.dir);
        }
      }
    }

    const rootVerificationCountStart = commands.length;
    if (rootManifest) {
      if (rootManifest.scripts.typecheck) {
        commands.push({
          label: `${pm} run typecheck`,
          cwd: repoPath,
          cmd: [pm, "run", "typecheck"],
          ecosystem: "ts-js",
        });
      }
      if (rootManifest.scripts.test) {
        commands.push({
          label: `${pm} run test`,
          cwd: repoPath,
          cmd: [pm, "run", "test"],
          ecosystem: "ts-js",
        });
      }
    }

    const rootHasScripts = commands.length > rootVerificationCountStart;

    try {
      if (!rootHasScripts) {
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
      }

      for (const sub of subEntries) {
        const hasSubDeps =
          existsSync(join(sub.dir, "node_modules")) ||
          hasRootNodeModules ||
          installedDirs.has(sub.dir) ||
          installedDirs.has(repoPath);
        if (sub.manifest.scripts.typecheck && hasSubDeps) {
          commands.push({
            label: `${sub.name}: typecheck`,
            cwd: sub.dir,
            cmd: [pm, "run", "typecheck"],
            ecosystem: "ts-js",
          });
        }
        if (sub.manifest.scripts.test && hasSubDeps) {
          commands.push({
            label: `${sub.name}: test`,
            cwd: sub.dir,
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
