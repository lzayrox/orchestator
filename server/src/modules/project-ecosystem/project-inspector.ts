import type { LanguageExtractor } from "../repo-graph/repo-graph.types";
import type {
  EcosystemId,
  EcosystemPlugin,
  ListProjectFilesOptions,
  VerificationCommand,
} from "./ecosystem.types";
import { goPlugin } from "./plugins/go.plugin";
import { pythonPlugin } from "./plugins/python.plugin";
import { rustPlugin } from "./plugins/rust.plugin";
import { tsJsPlugin } from "./plugins/ts-js.plugin";
import {
  loadProjectConfig,
  resolveConfigCommandCwd,
} from "./project-config";

const BASE_IGNORED_DIRS = new Set([".git", ".cache"]);

const LOCKFILES = new Set([
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "Cargo.lock",
  "go.sum",
  "poetry.lock",
]);

function normalizeRelPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

export class ProjectInspector {
  private readonly plugins: EcosystemPlugin[];

  constructor(
    plugins: EcosystemPlugin[] = [
      tsJsPlugin,
      pythonPlugin,
      rustPlugin,
      goPlugin,
    ],
  ) {
    this.plugins = [...plugins];
  }

  register(plugin: EcosystemPlugin): this {
    const idx = this.plugins.findIndex((p) => p.id === plugin.id);
    if (idx >= 0) {
      this.plugins[idx] = plugin;
    } else {
      this.plugins.push(plugin);
    }
    return this;
  }

  getPlugins(): readonly EcosystemPlugin[] {
    return this.plugins;
  }

  getExtractors(): LanguageExtractor[] {
    return this.plugins.map((p) => p.extractor);
  }

  getIgnoredDirs(): Set<string> {
    const dirs = new Set<string>(BASE_IGNORED_DIRS);
    for (const plugin of this.plugins) {
      for (const dir of plugin.ignoredDirs) {
        dirs.add(dir);
      }
    }
    return dirs;
  }

  shouldIncludeFile(
    rawPath: string,
    options?: Pick<ListProjectFilesOptions, "excludeLockfiles"> & {
      extraIgnoredDirs?: ReadonlySet<string>;
    },
  ): boolean {
    const normalized = normalizeRelPath(rawPath);
    if (!normalized) return false;
    const ignoredDirs = this.getIgnoredDirs();
    const segments = normalized.split("/");
    if (
      segments.some(
        (seg) => ignoredDirs.has(seg) || options?.extraIgnoredDirs?.has(seg),
      )
    ) {
      return false;
    }
    const fileName = segments[segments.length - 1] ?? "";
    if (options?.excludeLockfiles && LOCKFILES.has(fileName)) {
      return false;
    }
    if (
      fileName.endsWith(".db") ||
      fileName.endsWith(".sqlite") ||
      fileName.endsWith(".sqlite3")
    ) {
      return false;
    }
    return true;
  }

  async listProjectFiles(
    repoPath: string,
    options: ListProjectFilesOptions = {},
  ): Promise<string[]> {
    const maxFiles = options.maxFiles ?? 500;
    const config = await loadProjectConfig(repoPath);
    const extraIgnoredDirs = config?.ignore
      ? new Set(config.ignore)
      : undefined;
    const filterOpts = { ...options, extraIgnoredDirs };

    const proc = Bun.spawn(
      ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
      {
        cwd: repoPath,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const out = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;

    if (exitCode === 0 && out.trim()) {
      return out
        .trim()
        .split("\n")
        .map(normalizeRelPath)
        .filter((file) => this.shouldIncludeFile(file, filterOpts))
        .slice(0, maxFiles);
    }

    const glob = new Bun.Glob("**/*");
    const files: string[] = [];
    for await (const file of glob.scan({ cwd: repoPath })) {
      const normalized = normalizeRelPath(file);
      if (this.shouldIncludeFile(normalized, filterOpts)) {
        files.push(normalized);
      }
      if (files.length >= maxFiles) break;
    }
    return files;
  }

  async detectEcosystems(repoPath: string): Promise<EcosystemId[]> {
    const config = await loadProjectConfig(repoPath);
    if (config?.ecosystems && config.ecosystems.length > 0) {
      return config.ecosystems;
    }

    const detected = await Promise.all(
      this.plugins.map(async (plugin) => ({
        id: plugin.id,
        present: await plugin.detect(repoPath),
      })),
    );
    return detected.filter((item) => item.present).map((item) => item.id);
  }

  async detectVerificationCommands(
    repoPath: string,
  ): Promise<VerificationCommand[]> {
    const config = await loadProjectConfig(repoPath);
    if (config?.verify) {
      const resolved: VerificationCommand[] = [];
      for (const entry of config.verify) {
        const binary = entry.cmd[0];
        if (!binary || !Bun.which(binary)) continue;
        const cwd = resolveConfigCommandCwd(repoPath, entry.cwd);
        if (!cwd) continue;
        resolved.push({
          label: entry.label,
          cwd,
          cmd: entry.cmd,
          ecosystem: "custom",
        });
      }
      return resolved;
    }

    const commandGroups = await Promise.all(
      this.plugins.map((plugin) => plugin.detectVerificationCommands(repoPath)),
    );
    return commandGroups.flat();
  }
}

export const projectInspector = new ProjectInspector();
