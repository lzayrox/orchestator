import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preloadTargetFiles } from "./preload-files";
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

  test("deduplicates identical read-only tool calls per session and invalidates after edit_files", async () => {
    const sessionA = defaultWorktreeTools.createSession(["src/helper.ts"]);
    const sessionB = defaultWorktreeTools.createSession();

    const firstSearch = await sessionA.execute(worktreeDir, "search_code", {
      query: "greet",
    });
    expect(firstSearch.output).toContain("src/helper.ts");
    expect(firstSearch.warning).toBeUndefined();

    const duplicateSearch = await sessionA.execute(worktreeDir, "search_code", {
      query: "greet",
      subpath: ".",
      offset: 0,
    });
    expect(duplicateSearch.output).toContain("Already executed identical search_code");
    expect(duplicateSearch.warning).toContain("skipped redundant search_code(greet)");

    const otherSessionSearch = await sessionB.execute(worktreeDir, "search_code", {
      query: "greet",
    });
    expect(otherSessionSearch.output).toContain("src/helper.ts");
    expect(otherSessionSearch.warning).toBeUndefined();

    const firstList = await sessionA.execute(worktreeDir, "list_files", {
      subpath: "src",
    });
    expect(firstList.output).toContain("src/app.ts");
    expect(firstList.warning).toBeUndefined();

    const duplicateList = await sessionA.execute(worktreeDir, "list_files", {
      subpath: "src",
    });
    expect(duplicateList.output).toContain("Already executed identical list_files");
    expect(duplicateList.warning).toContain("skipped redundant list_files(src)");

    const preloadedRead = await sessionA.execute(worktreeDir, "read_files", {
      paths: ["./src/helper.ts"],
    });
    expect(preloadedRead.output).toContain("Already preloaded in full");
    expect(preloadedRead.warning).toContain("skipped redundant read_files");

    const rangeRead = await sessionA.execute(worktreeDir, "read_files", {
      paths: ["src/app.ts"],
      startLine: 1,
      endLine: 40,
    });
    expect(rangeRead.output).toContain("line-1:");
    expect(rangeRead.warning).toBeUndefined();

    const coveredRead = await sessionA.execute(worktreeDir, "read_files", {
      paths: ["src/app.ts"],
      startLine: 10,
      endLine: 25,
    });
    expect(coveredRead.output).toContain("Already read in earlier turns");
    expect(coveredRead.warning).toContain("skipped redundant read_files");

    const editResult = await sessionA.execute(worktreeDir, "edit_files", {
      operations: [
        {
          path: "src/helper.ts",
          mode: "patch",
          search: "return `hello ${name}`;",
          content: "return `hi ${name}`;",
        },
      ],
    });
    expect(editResult.output).toContain("PATCH OK: src/helper.ts");

    const searchAfterEdit = await sessionA.execute(worktreeDir, "search_code", {
      query: "greet",
    });
    expect(searchAfterEdit.output).toContain("src/helper.ts");
    expect(searchAfterEdit.warning).toBeUndefined();

    const readAfterEdit = await sessionA.execute(worktreeDir, "read_files", {
      paths: ["src/helper.ts"],
    });
    expect(readAfterEdit.output).toContain("hi ${name}");
    expect(readAfterEdit.warning).toBeUndefined();
  });

  test("preloadTargetFiles separates existing, missing, and oversized files", async () => {
    const result = await preloadTargetFiles(worktreeDir, [
      "src/helper.ts",
      "apps/new-app/src/domain/math.ts",
      "huge.txt",
    ]);

    expect(result.preloadedFiles).toEqual(["src/helper.ts"]);
    expect(result.missingFiles).toEqual(["apps/new-app/src/domain/math.ts"]);
    expect(result.skippedFiles).toEqual(["huge.txt"]);
    expect(result.block).toContain("src/helper.ts");
  });

  test("edit_files rejects invalid JSON on write and patch without corrupting disk", async () => {
    await Bun.write(
      join(worktreeDir, "package.json"),
      '{\n  "name": "demo",\n  "version": "1.0.0"\n}\n',
    );

    const invalidWrite = await defaultWorktreeTools.execute(
      worktreeDir,
      "edit_files",
      {
        operations: [
          {
            path: "broken.json",
            mode: "write",
            content: '{\n  "a": 1\n  "b": 2\n}\n',
          },
        ],
      },
    );
    expect(invalidWrite).toContain("WRITE ERROR in broken.json: invalid JSON");
    expect(await Bun.file(join(worktreeDir, "broken.json")).exists()).toBe(false);

    const invalidPatch = await defaultWorktreeTools.execute(
      worktreeDir,
      "edit_files",
      {
        operations: [
          {
            path: "package.json",
            mode: "patch",
            search: '"version": "1.0.0"',
            content: '"version": "1.0.0"\n  "extra": true',
          },
        ],
      },
    );
    expect(invalidPatch).toContain(
      "PATCH ERROR in package.json: resulting file is invalid JSON",
    );
    const untouched = await Bun.file(join(worktreeDir, "package.json")).text();
    expect(() => JSON.parse(untouched)).not.toThrow();

    const validTsconfig = await defaultWorktreeTools.execute(
      worktreeDir,
      "edit_files",
      {
        operations: [
          {
            path: "tsconfig.json",
            mode: "write",
            content: '{\n  "compilerOptions": {\n    "strict": true,\n  }\n}\n',
          },
        ],
      },
    );
    expect(validTsconfig).toContain("WRITE OK: tsconfig.json");
  });
});
