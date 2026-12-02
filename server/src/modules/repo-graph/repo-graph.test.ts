import { describe, expect, it } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { goExtractor } from "./extractors/go.extractor";
import { pythonExtractor } from "./extractors/python.extractor";
import { rustExtractor } from "./extractors/rust.extractor";
import { tsJsExtractor } from "./extractors/ts-js.extractor";
import { buildRepoGraph, buildRepoGraphFromSources } from "./repo-graph.builder";
import { formatNeighborhood } from "./repo-graph.formatter";

describe("tsJsExtractor.extract", () => {
  it("resolves relative imports, index files, @/ aliases, exports, and implements", () => {
    const allFiles = new Set([
      "web/src/hooks/useWorkbench.ts",
      "web/src/types/run.ts",
      "web/src/utils/spans.ts",
      "web/src/api/index.ts",
      "web/src/strategies/full-dag.ts",
    ]);

    const source = `
      import type { RunState } from "@/types/run";
      import { upsertSpan } from "../utils/spans";
      import { client } from "../api";
      import { external } from "lucide-react";

      export interface StrategyPort {
        execute(): Promise<void>;
      }

      export class FullDagStrategy implements StrategyPort, Disposable {
        async execute() {}
      }

      export function helperFn() {}
    `;

    const result = tsJsExtractor.extract(source, {
      filePath: "web/src/hooks/useWorkbench.ts",
      allFiles,
    });

    expect(result.imports).toEqual([
      "web/src/types/run.ts",
      "web/src/utils/spans.ts",
      "web/src/api/index.ts",
    ]);
    expect(result.exports).toContain("StrategyPort");
    expect(result.exports).toContain("FullDagStrategy");
    expect(result.exports).toContain("helperFn");
    expect(result.implementsInterfaces).toEqual(["StrategyPort", "Disposable"]);
  });
});

describe("pythonExtractor.extract", () => {
  it("resolves absolute and relative imports, package __init__.py, exports, and base classes", () => {
    const allFiles = new Set([
      "app/services/order.py",
      "app/services/payment.py",
      "app/models/__init__.py",
      "app/shared/ports.py",
    ]);

    const source = `
      import os
      from app.models import Order
      from .payment import charge
      from ..shared.ports import PaymentPort

      class StripePayment(PaymentPort):
          pass

      def process_order():
          pass
    `;

    const result = pythonExtractor.extract(source, {
      filePath: "app/services/order.py",
      allFiles,
    });

    expect(result.imports).toEqual([
      "app/models/__init__.py",
      "app/services/payment.py",
      "app/shared/ports.py",
    ]);
    expect(result.exports).toContain("StripePayment");
    expect(result.exports).toContain("process_order");
    expect(result.implementsInterfaces).toEqual(["PaymentPort"]);
  });
});

describe("rustExtractor.extract", () => {
  it("resolves mod, use crate::, use super::, pub symbols, and impl Trait for Struct", () => {
    const allFiles = new Set([
      "src/orchestrator/mod.rs",
      "src/orchestrator/runner.rs",
      "src/orchestrator/ports.rs",
      "src/utils/timer.rs",
    ]);

    const source = `
      mod runner;
      use crate::utils::timer::start_timer;
      use super::orchestrator::ports::RunnerPort;
      use std::collections::HashMap;

      pub trait Executor {}
      pub struct DagRunner;
      pub fn create_runner() {}

      impl RunnerPort for DagRunner {}
    `;

    const result = rustExtractor.extract(source, {
      filePath: "src/orchestrator/mod.rs",
      allFiles,
    });

    expect(result.imports).toEqual([
      "src/orchestrator/runner.rs",
      "src/utils/timer.rs",
      "src/orchestrator/ports.rs",
    ]);
    expect(result.exports).toContain("Executor");
    expect(result.exports).toContain("DagRunner");
    expect(result.exports).toContain("create_runner");
    expect(result.implementsInterfaces).toEqual(["RunnerPort"]);
  });
});

describe("goExtractor.extract", () => {
  it("resolves internal module package imports to package .go files and extracts exported symbols", () => {
    const allFiles = new Set([
      "go.mod",
      "cmd/server/main.go",
      "internal/sessions/store.go",
      "internal/sessions/types.go",
      "internal/http/handler.go",
    ]);

    const source = `
      package main

      import (
        "fmt"
        "github.com/acme/orch/internal/sessions"
        httpapi "github.com/acme/orch/internal/http"
      )

      type AppServer struct{}

      func NewServer() *AppServer {
        return &AppServer{}
      }

      func privateHelper() {}
    `;

    const result = goExtractor.extract(source, {
      filePath: "cmd/server/main.go",
      allFiles,
      goModuleName: "github.com/acme/orch",
    });

    expect(result.imports).toEqual([
      "internal/sessions/store.go",
      "internal/sessions/types.go",
      "internal/http/handler.go",
    ]);
    expect(result.exports).toContain("AppServer");
    expect(result.exports).toContain("NewServer");
    expect(result.exports).not.toContain("privateHelper");
  });
});

describe("buildRepoGraphFromSources", () => {
  it("builds bidirectional imports/importedBy and maps interfaces to implementations", () => {
    const graph = buildRepoGraphFromSources({
      "src/ports.ts": `
        export interface OrchestrationStrategy {
          execute(): Promise<void>;
        }
      `,
      "src/usecase.ts": `
        import type { OrchestrationStrategy } from "./ports";
        export class OrchestrateTaskUseCase {}
      `,
      "src/direct.strategy.ts": `
        import type { OrchestrationStrategy } from "./ports";
        export class DirectAnswerStrategy implements OrchestrationStrategy {
          async execute() {}
        }
      `,
      "src/full-dag.strategy.ts": `
        import type { OrchestrationStrategy } from "./ports";
        export class FullDagStrategy implements OrchestrationStrategy {
          async execute() {}
        }
      `,
      "README.md": "# ignored markdown",
    });

    expect(graph.nodes.has("README.md")).toBe(false);

    const portsNode = graph.nodes.get("src/ports.ts");
    expect(portsNode?.importedBy).toEqual([
      "src/usecase.ts",
      "src/direct.strategy.ts",
      "src/full-dag.strategy.ts",
    ]);

    const usecaseNode = graph.nodes.get("src/usecase.ts");
    expect(usecaseNode?.imports).toEqual(["src/ports.ts"]);

    expect(
      graph.implementationsByInterface.get("OrchestrationStrategy"),
    ).toEqual(["src/direct.strategy.ts", "src/full-dag.strategy.ts"]);
  });

  it("extracts go.mod module name automatically for Go repositories", () => {
    const graph = buildRepoGraphFromSources({
      "go.mod": "module example.com/myrepo\n\ngo 1.22\n",
      "main.go": `
        package main
        import "example.com/myrepo/pkg/worker"
        func Main() {}
      `,
      "pkg/worker/runner.go": `
        package worker
        func Run() {}
      `,
    });

    expect(graph.nodes.get("main.go")?.imports).toEqual([
      "pkg/worker/runner.go",
    ]);
    expect(graph.nodes.get("pkg/worker/runner.go")?.importedBy).toEqual([
      "main.go",
    ]);
  });
});

describe("buildRepoGraph", () => {
  it("scans a repository directory on disk and ignores node_modules, dist, and .git", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "repo-graph-test-"));
    try {
      await mkdir(join(tempDir, "src"), { recursive: true });
      await mkdir(join(tempDir, "node_modules", "pkg"), { recursive: true });
      await mkdir(join(tempDir, "dist"), { recursive: true });

      await writeFile(
        join(tempDir, "src", "a.ts"),
        `import { b } from "./b";\nexport const a = b;\n`,
      );
      await writeFile(join(tempDir, "src", "b.ts"), `export const b = 42;\n`);
      await writeFile(
        join(tempDir, "node_modules", "pkg", "index.js"),
        `export const ignored = true;\n`,
      );
      await writeFile(
        join(tempDir, "dist", "bundle.js"),
        `export const built = true;\n`,
      );

      const graph = await buildRepoGraph(tempDir);

      expect(graph.nodes.has("src/a.ts")).toBe(true);
      expect(graph.nodes.has("src/b.ts")).toBe(true);
      expect(graph.nodes.has("node_modules/pkg/index.js")).toBe(false);
      expect(graph.nodes.has("dist/bundle.js")).toBe(false);
      expect(graph.nodes.get("src/a.ts")?.imports).toEqual(["src/b.ts"]);
      expect(graph.nodes.get("src/b.ts")?.importedBy).toEqual(["src/a.ts"]);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("formatNeighborhood", () => {
  it("formats 1-hop imports, importedBy, and interface implementations for target files", () => {
    const graph = buildRepoGraphFromSources({
      "src/ports.ts": `
        export interface OrchestrationStrategy {
          execute(): Promise<void>;
        }
      `,
      "src/controller.ts": `
        import { OrchestrateTaskUseCase } from "./usecase";
        export function handle() { return OrchestrateTaskUseCase; }
      `,
      "src/usecase.ts": `
        import type { OrchestrationStrategy } from "./ports";
        export class OrchestrateTaskUseCase {}
      `,
      "src/plan.strategy.ts": `
        import type { OrchestrationStrategy } from "./ports";
        export class FullDagStrategy implements OrchestrationStrategy {
          async execute() {}
        }
      `,
    });

    const formatted = formatNeighborhood(graph, ["src/usecase.ts"]);

    expect(formatted).toContain("src/usecase.ts");
    expect(formatted).toContain("src/controller.ts");
    expect(formatted).toContain("src/ports.ts");
    expect(formatted).toContain("OrchestrationStrategy");
    expect(formatted).toContain("src/plan.strategy.ts");
  });

  it("includes 2-hop upstreamCallers so leaf services can see top-level callers", () => {
    const graph = buildRepoGraphFromSources({
      "src/usecase.ts": `
        import { FullDagStrategy } from "./full-dag.strategy";
        export const s = FullDagStrategy;
      `,
      "src/full-dag.strategy.ts": `
        import { PlanExecutionService } from "./plan-execution.service";
        export class FullDagStrategy { service = PlanExecutionService; }
      `,
      "src/plan-execution.service.ts": `
        export class PlanExecutionService {}
      `,
    });

    const formatted = formatNeighborhood(graph, [
      "src/plan-execution.service.ts",
    ]);

    expect(formatted).toContain("importedBy: src/full-dag.strategy.ts");
    expect(formatted).toContain("upstreamCallers: src/usecase.ts");
  });

  it("returns an empty string when targetFiles is empty or none exist in the graph", () => {
    const graph = buildRepoGraphFromSources({
      "src/a.ts": `export const a = 1;`,
    });

    expect(formatNeighborhood(graph, [])).toBe("");
    expect(formatNeighborhood(graph, ["src/missing.ts"])).toBe("");
  });
});
