import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectInspector } from "./project-inspector";

describe("ProjectInspector (multi-ecosystem plugins)", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "orch-eco-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  test("exposes all 4 language extractors and unified ignored directories", () => {
    const extractorIds = projectInspector.getExtractors().map((e) => e.id);
    expect(extractorIds).toEqual(["ts-js", "python", "rust", "go"]);

    const ignored = projectInspector.getIgnoredDirs();
    expect(ignored.has("node_modules")).toBe(true);
    expect(ignored.has("target")).toBe(true);
    expect(ignored.has("__pycache__")).toBe(true);
    expect(ignored.has("vendor")).toBe(true);
  });

  test("detects multiple ecosystems in a polyglot repo", async () => {
    await writeFile(
      join(tempDir, "package.json"),
      JSON.stringify({ name: "poly", scripts: { test: "bun test" } }),
    );
    await writeFile(join(tempDir, "Cargo.toml"), '[package]\nname = "demo"\n');
    await writeFile(join(tempDir, "go.mod"), "module example.com/demo\n");
    await writeFile(join(tempDir, "pyproject.toml"), "[project]\nname = 'demo'\n");

    const ecosystems = await projectInspector.detectEcosystems(tempDir);
    expect(ecosystems).toEqual(["ts-js", "python", "rust", "go"]);
  });

  test("lists project files while excluding ignored dirs, lockfiles, and SQLite DBs", async () => {
    await mkdir(join(tempDir, "src"), { recursive: true });
    await mkdir(join(tempDir, "node_modules/pkg"), { recursive: true });
    await mkdir(join(tempDir, "target/debug"), { recursive: true });
    await writeFile(join(tempDir, "src/index.ts"), "export const x = 1;\n");
    await writeFile(join(tempDir, "bun.lock"), "lock");
    await writeFile(join(tempDir, "data.db"), "sqlite");
    await writeFile(join(tempDir, "node_modules/pkg/a.js"), "");
    await writeFile(join(tempDir, "target/debug/out"), "");

    const files = await projectInspector.listProjectFiles(tempDir, {
      excludeLockfiles: true,
    });
    expect(files).toEqual(["src/index.ts"]);
  });

  test("detects ts-js verification commands from package.json", async () => {
    await writeFile(
      join(tempDir, "package.json"),
      JSON.stringify({
        name: "app",
        scripts: { typecheck: "tsc --noEmit", test: "bun test" },
      }),
    );
    await writeFile(join(tempDir, "bun.lock"), "");

    const commands = await projectInspector.detectVerificationCommands(tempDir);
    expect(commands.map((c) => c.label)).toEqual([
      "bun run typecheck",
      "bun run test",
    ]);
    expect(commands.every((c) => c.ecosystem === "ts-js")).toBe(true);
  });

  test("prioritizes .orchestrator/config.json overrides and blocks escaping cwd", async () => {
    await mkdir(join(tempDir, ".orchestrator"), { recursive: true });
    await mkdir(join(tempDir, "generated"), { recursive: true });
    await mkdir(join(tempDir, "src"), { recursive: true });
    await writeFile(join(tempDir, "src/app.ts"), "export const ok = true;\n");
    await writeFile(join(tempDir, "generated/out.ts"), "export const x = 1;\n");
    await writeFile(
      join(tempDir, ".orchestrator/config.json"),
      JSON.stringify({
        ecosystems: ["rust"],
        ignore: ["generated"],
        verify: [
          { label: "custom-check", cmd: ["bun", "--version"] },
          { label: "escaped", cmd: ["bun", "--version"], cwd: "../../etc" },
        ],
      }),
    );

    expect(await projectInspector.detectEcosystems(tempDir)).toEqual(["rust"]);

    const files = await projectInspector.listProjectFiles(tempDir);
    expect(files).toContain("src/app.ts");
    expect(files).not.toContain("generated/out.ts");

    const commands = await projectInspector.detectVerificationCommands(tempDir);
    expect(commands.map((c) => c.label)).toEqual(["custom-check"]);
    expect(commands[0]?.ecosystem).toBe("custom");
  });
});
