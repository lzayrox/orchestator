const MAX_SESSION_TITLE_CHARS = 80;

export function normalizeSessionTitle(raw: string): string | null {
  const collapsed = raw
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'`«»]+|["'`«»]+$/g, "")
    .replace(/[.!?]+$/g, "")
    .trim();

  if (!collapsed) {
    return null;
  }

  if (collapsed.length <= MAX_SESSION_TITLE_CHARS) {
    return collapsed;
  }

  return `${collapsed.slice(0, MAX_SESSION_TITLE_CHARS - 1).trimEnd()}…`;
}
