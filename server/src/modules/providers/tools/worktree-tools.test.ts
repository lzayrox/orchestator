import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSafePath } from "./safe-path";
import { defaultWorktreeTools } from "./tool-registry";

describe("Worktree tools and filesystem sandbox", () => {
  let worktreeDir: string;
  let outsideDir: string;

  beforeEach(async () => {
    worktreeDir = await mkdtemp(join(tmpdir(), "orch-tools-wt-"));
    outsideDir = await mkdtemp(join(tmpdir(), "orch-tools-outside-"));

    await mkdir(join(worktreeDir, "src"), { recursive: true });
    await mkdir(join(worktreeDir, "node_modules/pkg"), { recursive: true });
    await mkdir(join(worktreeDir, ".git"), { recursive: true });

    const longContent = Array.from(
      { length: 260 },
      (_, idx) => `line-${idx + 1}: export const v${idx + 1} = ${idx + 1};`,
    ).join("\n");

    await Bun.write(join(worktreeDir, "src/app.ts"), longContent);
    await Bun.write(
      join(worktreeDir, "src/helper.ts"),
      "export function greet(name: string) {\n  return `hello ${name}`;\n}\n",
    );
    await Bun.write(
      join(worktreeDir, "src/App.tsx"),
      'export function App() {\n  return <main className="font-mono">hi</main>;\n}\n',
    );
    await Bun.write(
      join(worktreeDir, "index.html"),
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />\n',
    );
    await Bun.write(
      join(worktreeDir, "src/index.css"),
      "body { font-family: var(--font-sans); }\n",
    );
    await Bun.write(
      join(worktreeDir, "node_modules/pkg/index.js"),
      "const secretNeedle = 'needle-in-node-modules';\n",
    );
    await Bun.write(
      join(worktreeDir, "bun.lock"),
      "needle-in-lockfile\n".repeat(50),
    );
    await Bun.write(join(worktreeDir, "data.db"), "needle-in-sqlite-db\n");
    await Bun.write(
      join(worktreeDir, "huge.txt"),
      "x".repeat(2 * 1024 * 1024 + 128),
    );
    await Bun.write(join(outsideDir, "secret.txt"), "top-secret-outside");
    await symlink(
      join(outsideDir, "secret.txt"),
      join(worktreeDir, "src/escape-link.txt"),
    );
  });

  afterEach(async () => {
    await Promise.all([
      rm(worktreeDir, { recursive: true, force: true }),
      rm(outsideDir, { recursive: true, force: true }),
    ]);
  });

  test("blocks path traversal and symlink escapes outside the worktree", () => {
    expect(() => resolveSafePath(worktreeDir, "../secret.txt")).toThrow(
      /Access denied outside worktree/,
    );
    expect(() => resolveSafePath(worktreeDir, "/etc/passwd")).toThrow(
      /Access denied outside worktree/,
    );
    expect(() =>
      resolveSafePath(worktreeDir, "src/escape-link.txt"),
    ).toThrow(/Symlink escapes worktree/);
  });

  test("list_files excludes node_modules, .git, lockfiles, and databases, and supports glob filtering", async () => {
    const output = await defaultWorktreeTools.execute(
      worktreeDir,
      "list_files",
      {},
    );

    expect(output).toContain("src/app.ts");
    expect(output).toContain("src/helper.ts");
    expect(output).not.toContain("node_modules");
    expect(output).not.toContain("bun.lock");
    expect(output).not.toContain("data.db");
    expect(output).not.toContain(".git");

    const filtered = await defaultWorktreeTools.execute(
      worktreeDir,
      "list_files",
      { glob: "*.{tsx,html,css}" },
    );
    expect(filtered).toContain("index.html");
    expect(filtered).toContain("src/App.tsx");
    expect(filtered).toContain("src/index.css");
    expect(filtered).not.toContain("src/app.ts");
    expect(filtered).not.toContain("src/helper.ts");
  });

  test("search_code excludes ignored files, supports glob filtering, and paginates with offset and limit", async () => {
    const ignoredSearch = await defaultWorktreeTools.execute(
      worktreeDir,
      "search_code",
      { query: "needle-in-" },
    );
    expect(ignoredSearch).toBe("No matches found.");

    const htmlOnly = await defaultWorktreeTools.execute(
      worktreeDir,
      "search_code",
      { query: "fonts.googleapis", glob: "*.html" },
    );
    expect(htmlOnly).toContain("index.html");

    const cssOnlyMiss = await defaultWorktreeTools.execute(
      worktreeDir,
      "search_code",
      { query: "fonts.googleapis", glob: "*.css" },
    );
    expect(cssOnlyMiss).toBe("No matches found.");

    const firstPage = await defaultWorktreeTools.execute(
      worktreeDir,
      "search_code",
      { query: "export const", subpath: "src", offset: 0, limit: 5 },
    );
    expect(firstPage).toContain("line-1:");
    expect(firstPage).toContain("Call search_code with offset=5");

    const secondPage = await defaultWorktreeTools.execute(
      worktreeDir,
      "search_code",
      { query: "export const", subpath: "src", offset: 5, limit: 5 },
    );
    expect(secondPage).not.toContain("line-1:");
  });

  test("read_files chunks large files with line numbers and skips files over 2MB", async () => {
    const firstChunk = await defaultWorktreeTools.execute(
      worktreeDir,
      "read_files",
      { paths: ["src/app.ts"], startLine: 1, endLine: 20 },
    );
    expect(firstChunk).toContain("(lines 1-20 of 260)");
    expect(firstChunk).toContain("1| line-1:");
    expect(firstChunk).toContain("startLine=21");
    expect(firstChunk).not.toContain("line-25:");

    const nextChunk = await defaultWorktreeTools.execute(
      worktreeDir,
      "read_files",
      { paths: ["src/app.ts"], startLine: 250, endLine: 260 },
    );
    expect(nextChunk).toContain("260| line-260:");
    expect(nextChunk).not.toContain("More lines available");

    const hugeRead = await defaultWorktreeTools.execute(
      worktreeDir,
      "read_files",
      { paths: ["huge.txt"] },
    );
    expect(hugeRead).toContain("SKIPPED: file size");
  });

  test("edit_files patches and writes files, reports patch mismatch, and validates args via Zod", async () => {
    const editResult = await defaultWorktreeTools.execute(
      worktreeDir,
      "edit_files",
      {
        operations: [
          {
            path: "src/helper.ts",
            mode: "patch",
            search: "return `hello ${name}`;",
            content: "return `hola ${name}`;",
          },
          {
            path: "src/helper.ts",
            mode: "patch",
            search: "non-existent-block",
            content: "replacement",
          },
          {
            path: "src/created.ts",
            mode: "write",
            content: "export const created = true;\n",
          },
        ],
      },
    );

    expect(editResult).toContain("PATCH OK: src/helper.ts");
    expect(editResult).toContain("PATCH ERROR in src/helper.ts");
    expect(editResult).toContain("WRITE OK: src/created.ts");

    const updatedHelper = await Bun.file(
      join(worktreeDir, "src/helper.ts"),
    ).text();
    expect(updatedHelper).toContain("hola ${name}");

    const singlePathAliasResult = await defaultWorktreeTools.execute(
      worktreeDir,
      "read_files",
      { path: "src/helper.ts" },
    );
    expect(singlePathAliasResult).toContain("hola ${name}");

    const invalidArgsResult = await defaultWorktreeTools.execute(
      worktreeDir,
      "read_files",
      { paths: [] },
    );
    expect(invalidArgsResult).toContain("Invalid arguments for read_files");
  });

  test("run_command executes allowed dev commands inside worktree and blocks unsafe commands or traversal", async () => {
    expect(defaultWorktreeTools.isReadOnly("list_files")).toBe(true);
    expect(defaultWorktreeTools.isReadOnly("search_code")).toBe(true);
    expect(defaultWorktreeTools.isReadOnly("read_files")).toBe(true);
    expect(defaultWorktreeTools.isReadOnly("edit_files")).toBe(false);
    expect(defaultWorktreeTools.isReadOnly("run_command")).toBe(false);

    const okResult = await defaultWorktreeTools.execute(
      worktreeDir,
      "run_command",
      { command: "bun --version" },
    );
    expect(okResult).toContain("Exit code: 0");

    const blockedExec = await defaultWorktreeTools.execute(
      worktreeDir,
      "run_command",
      { command: "rm -rf src" },
    );
    expect(blockedExec).toContain("not in the allowed development commands list");

    const blockedChain = await defaultWorktreeTools.execute(
      worktreeDir,
      "run_command",
      { command: "bun --version && ls" },
    );
    expect(blockedChain).toContain("Shell chaining, pipes, redirects, and subshells are not allowed");

    const blockedGitPush = await defaultWorktreeTools.execute(
      worktreeDir,
      "run_command",
      { command: "git push origin main" },
    );
    expect(blockedGitPush).toContain('Git subcommand "push" is not allowed');

    const blockedTraversal = await defaultWorktreeTools.execute(
      worktreeDir,
      "run_command",
      { command: "bun --version", cwd: "../" },
    );
    expect(blockedTraversal).toContain("ERROR:");
  });
});
