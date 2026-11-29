import { realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, relative, resolve } from "node:path";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export interface ServerBindConfig {
  hostname: string;
  port: number;
  apiToken: string | undefined;
}

export type RepoPathErrorCode =
  | "EMPTY_PATH"
  | "NOT_FOUND"
  | "NOT_DIRECTORY"
  | "OUTSIDE_ALLOWED_ROOTS";

export class RepoPathValidationError extends Error {
  readonly code: RepoPathErrorCode;

  constructor(code: RepoPathErrorCode, message: string) {
    super(message);
    this.name = "RepoPathValidationError";
    this.code = code;
  }
}

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase());
}

export function resolveServerBindConfig(
  env: Record<string, string | undefined> = process.env,
): ServerBindConfig {
  const hostname = env.HOST?.trim() || "127.0.0.1";
  const port = Number(env.PORT ?? 3001);
  const apiToken = env.API_TOKEN?.trim() || undefined;

  if (!isLoopbackHost(hostname) && !apiToken) {
    throw new Error(
      `Refusing to bind to non-loopback host "${hostname}" without API_TOKEN configured.`,
    );
  }

  return { hostname, port, apiToken };
}

function isWithinRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = relative(canonicalRoot, canonicalTarget);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export async function validateRepoPath(
  rawPath: string,
  allowedRootsRaw: string | undefined = process.env.ALLOWED_REPO_ROOTS,
): Promise<string> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new RepoPathValidationError("EMPTY_PATH", "repoPath must not be empty.");
  }

  let canonicalPath: string;
  try {
    canonicalPath = await realpath(resolve(trimmed));
    const info = await stat(canonicalPath);
    if (!info.isDirectory()) {
      throw new RepoPathValidationError(
        "NOT_DIRECTORY",
        "repoPath must be an existing directory.",
      );
    }
  } catch (err) {
    if (err instanceof RepoPathValidationError) {
      throw err;
    }
    throw new RepoPathValidationError(
      "NOT_FOUND",
      "repoPath does not exist or is not accessible.",
    );
  }

  const rawRoots = (allowedRootsRaw ?? "")
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (rawRoots.length === 0) {
    return canonicalPath;
  }

  const canonicalRoots: string[] = [];
  for (const root of rawRoots) {
    try {
      canonicalRoots.push(await realpath(resolve(root)));
    } catch {}
  }

  if (canonicalRoots.length === 0) {
    throw new RepoPathValidationError(
      "OUTSIDE_ALLOWED_ROOTS",
      "None of the configured ALLOWED_REPO_ROOTS directories exist.",
    );
  }

  const allowed = canonicalRoots.some((root) =>
    isWithinRoot(root, canonicalPath),
  );
  if (!allowed) {
    throw new RepoPathValidationError(
      "OUTSIDE_ALLOWED_ROOTS",
      "repoPath is outside ALLOWED_REPO_ROOTS.",
    );
  }

  return canonicalPath;
}
