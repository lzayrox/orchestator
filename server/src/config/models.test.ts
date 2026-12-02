import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  resolveApiParams,
  resolveCliFlags,
  ServerConfigSchema,
} from "./models";
import { mergeCapabilities } from "../modules/providers/group";
import {
  selectCliFlagsForStructured,
  selectCliFlagsForWork,
} from "../modules/providers/adapters/cli.adapter";

const baseCapabilities = {
  canPlan: false,
  canWork: true,
  editsFilesNatively: true,
  supportsVision: false,
  costTier: "subscription" as const,
  maxConcurrency: 2,
  roles: ["code" as const],
  strengthTier: "strong" as const,
};

describe("model profiles and flags configuration", () => {
  test("parses the repository server/config.json successfully", () => {
    const configPath = fileURLToPath(
      new URL("../../config.json", import.meta.url),
    );
    const raw = JSON.parse(readFileSync(configPath, "utf-8")) as unknown;
    const parsed = ServerConfigSchema.parse(raw);

    expect(parsed.providers.agy.defaultFlags?.common).toEqual([
      "--dangerously-skip-permissions",
    ]);
    expect(parsed.providers.agy.profiles?.planner?.flags?.structured).toEqual([
      "--mode",
      "plan",
    ]);
    expect(parsed.providers.codex.defaultFlags?.structured).toEqual([
      "-s",
      "read-only",
    ]);
  });

  test("rejects an unknown profile reference in CLI and OpenAI providers", () => {
    const configPath = fileURLToPath(
      new URL("../../config.json", import.meta.url),
    );
    const raw = JSON.parse(readFileSync(configPath, "utf-8")) as {
      providers: {
        agy: { models: Array<{ model: string; profile?: string }> };
        odu: { models: Array<{ model: string; profile?: string }> };
      };
    };

    const invalidAgy = structuredClone(raw);
    invalidAgy.providers.agy.models[0]!.profile = "non-existent";
    expect(ServerConfigSchema.safeParse(invalidAgy).success).toBe(false);

    const invalidOdu = structuredClone(raw);
    invalidOdu.providers.odu.models[0]!.profile = "missing-profile";
    expect(ServerConfigSchema.safeParse(invalidOdu).success).toBe(false);
  });

  test("resolveCliFlags replaces flags per key across default, profile, and model", () => {
    const resolved = resolveCliFlags(
      {
        common: ["--dangerously-skip-permissions"],
        structured: ["--mode", "plan"],
        readOnly: ["--read-only"],
      },
      {
        structured: ["--disable-slash-commands"],
        work: ["--fast"],
      },
      {
        write: ["--write-mode"],
      },
    );

    expect(resolved).toEqual({
      common: ["--dangerously-skip-permissions"],
      work: ["--fast"],
      readOnly: ["--read-only"],
      write: ["--write-mode"],
      structured: ["--disable-slash-commands"],
    });
  });

  test("selectCliFlags combines common with mode-specific or structured flags", () => {
    const flags = {
      common: ["--common"],
      work: ["--work"],
      readOnly: ["--ro"],
      write: ["--rw"],
      structured: ["--mode", "plan"],
    };

    expect(selectCliFlagsForWork(flags, "read-only")).toEqual([
      "--common",
      "--work",
      "--ro",
    ]);
    expect(selectCliFlagsForWork(flags, "write")).toEqual([
      "--common",
      "--work",
      "--rw",
    ]);
    expect(selectCliFlagsForStructured(flags)).toEqual([
      "--common",
      "--mode",
      "plan",
    ]);
  });

  test("resolveApiParams merges default, profile, and model layers", () => {
    const resolved = resolveApiParams(
      { temperature: 0.2, maxTokens: 4096 },
      { reasoningEffort: "medium", temperature: 0.1 },
      { reasoningEffort: "high" },
    );

    expect(resolved).toEqual({
      temperature: 0.1,
      maxTokens: 4096,
      reasoningEffort: "high",
    });
  });

  test("mergeCapabilities applies default, profile, and model overrides in order", () => {
    const merged = mergeCapabilities(
      baseCapabilities,
      { canPlan: true, maxConcurrency: 4 },
      { maxConcurrency: 1 },
    );

    expect(merged.canPlan).toBe(true);
    expect(merged.maxConcurrency).toBe(1);
    expect(merged.canWork).toBe(true);
  });
});
