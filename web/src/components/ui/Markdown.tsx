import { Fragment, isValidElement, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../../utils/cn";
import { formatLanguageLabel, highlightCode } from "../../utils/highlightCode";
import { CopyButton } from "./CopyButton";

interface MarkdownProps {
  content: string;
  className?: string;
}

const BR_TAG_RE = /<br\s*\/?>/gi;

const INLINE_LATEX_REPLACEMENTS: ReadonlyArray<[RegExp, string]> = [
  [/\$(?:\\|[\r\n])?rightarrow\$/g, "→"],
  [/\$(?:\\|[\r\n])?ightarrow\$/g, "→"],
  [/\$(?:\\)?leftarrow\$/g, "←"],
  [/\$(?:\\)?leftrightarrow\$/g, "↔"],
  [/\$(?:\\)?Rightarrow\$/g, "⇒"],
  [/\$(?:\\)?Leftarrow\$/g, "⇐"],
  [/\$(?:\\)?Leftrightarrow\$/g, "⇔"],
  [/\$(?:\\)?to\$/g, "→"],
];

function normalizeMarkdown(text: string): string {
  let normalized = text
    .replace(/\u00A0/g, " ")
    .replace(/[\u200B\uFEFF]/g, "")
    .replace(/^\\(#{1,6})\s+/gm, "$1 ")
    .replace(/\|\s+\|(\s*\d+\s*\|)/g, "|\n|$1");

  for (const [pattern, replacement] of INLINE_LATEX_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized;
}

function renderWithLineBreaks(node: ReactNode): ReactNode {
  if (typeof node === "string") {
    if (!BR_TAG_RE.test(node)) return node;
    BR_TAG_RE.lastIndex = 0;
    const parts = node.split(BR_TAG_RE);
    return parts.map((part, idx) => (
      <Fragment key={idx}>
        {idx > 0 && <br />}
        {part}
      </Fragment>
    ));
  }
  if (Array.isArray(node)) {
    return node.map((child, idx) => (
      <Fragment key={idx}>{renderWithLineBreaks(child)}</Fragment>
    ));
  }
  return node;
}

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

const CALLOUT_STYLES: ReadonlyArray<{ pattern: RegExp; className: string }> = [
  {
    pattern: /^\s*(warning|advertencia|caution)\s*:/i,
    className:
      "border-l-2 border-amber-400/80 bg-amber-500/[0.08] text-amber-100/90",
  },
  {
    pattern: /^\s*(tip|consejo)\s*:/i,
    className:
      "border-l-2 border-emerald-400/80 bg-emerald-500/[0.08] text-emerald-100/90",
  },
  {
    pattern: /^\s*(note|nota|important|importante)\s*:/i,
    className:
      "border-l-2 border-sky-400/80 bg-sky-500/[0.08] text-sky-100/90",
  },
  {
    pattern: /^\s*(summary|resumen)\s*:/i,
    className:
      "border-l-2 border-accent/80 bg-accent/[0.08] text-ink-secondary",
  },
];

function resolveCalloutClass(children: ReactNode): string {
  const text = extractText(children);
  for (const item of CALLOUT_STYLES) {
    if (item.pattern.test(text)) {
      return item.className;
    }
  }
  return "border-l-2 border-accent/70 bg-surface/40 text-ink-muted";
}

function CodeBlock({
  language,
  code,
}: {
  language: string | null;
  code: string;
}) {
  const highlightedHtml = useMemo(
    () => highlightCode(code, language),
    [code, language],
  );

  return (
    <div className="code-block mt-1.5 mb-3 overflow-hidden rounded-lg border border-line bg-[#0d1117] leading-normal">
      <div className="flex items-center justify-between border-b border-line bg-surface/80 px-3 py-1">
        <span className="font-mono text-[11px] leading-none text-ink-muted">
          {formatLanguageLabel(language)}
        </span>
        <CopyButton text={code} size="xs" />
      </div>
      <pre className="code-highlight overflow-x-auto px-3.5 py-2.5 font-mono text-[12.5px] leading-[1.6] text-[#c9d1d9]">
        <code dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
      </pre>
    </div>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mb-2.5 mt-6 border-b border-line pb-1.5 text-xl font-semibold text-ink first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-2 mt-5 border-b border-line/70 pb-1 text-[1.0625rem] font-semibold text-ink first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-1.5 mt-4 text-[0.9375rem] font-semibold text-ink first:mt-0">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wider text-ink-subtle first:mt-0">
      {children}
    </h4>
  ),
  p: ({ children }) => (
    <p className="my-2.5 text-[0.9375rem] leading-7 text-ink-secondary first:mt-0 last:mb-0">
      {renderWithLineBreaks(children)}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="my-2.5 list-disc space-y-1.5 pl-5 text-[0.9375rem] leading-7 text-ink-secondary">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2.5 list-decimal space-y-1.5 pl-5 text-[0.9375rem] leading-7 text-ink-secondary">
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="pl-0.5">{renderWithLineBreaks(children)}</li>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-ink">{children}</strong>
  ),
  em: ({ children }) => <em className="italic text-ink-subtle">{children}</em>,
  hr: () => <hr className="my-4 border-line" />,
  blockquote: ({ children }) => (
    <blockquote
      className={cn(
        "my-3 rounded-r-lg py-2 pl-3.5 pr-3 text-[0.9375rem] leading-7",
        resolveCalloutClass(children),
      )}
    >
      {children}
    </blockquote>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-accent-soft underline decoration-accent/50 underline-offset-2 transition hover:text-accent-bright"
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border border-line bg-surface/40">
      <table className="w-full border-collapse text-left text-xs">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-line bg-surface-elevated/70 text-ink-subtle">
      {children}
    </thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-line/60">{children}</tbody>
  ),
  tr: ({ children }) => (
    <tr className="transition-colors hover:bg-surface-elevated/30">
      {children}
    </tr>
  ),
  th: ({ children }) => (
    <th className="px-3 py-2 font-medium text-ink">
      {renderWithLineBreaks(children)}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2 align-top text-ink-secondary">
      {renderWithLineBreaks(children)}
    </td>
  ),
  pre: ({ children }) => {
    if (
      isValidElement<{ className?: string; children?: ReactNode }>(children)
    ) {
      const match = /language-([^\s]+)/.exec(children.props.className ?? "");
      const code = extractText(children.props.children).replace(/\n$/, "");
      return <CodeBlock language={match?.[1] ?? null} code={code} />;
    }
    return (
      <pre className="my-3 overflow-x-auto rounded-lg border border-line bg-canvas p-3.5 font-mono text-xs leading-relaxed text-ink-secondary">
        {children}
      </pre>
    );
  },
  code: ({ className, children }) => (
    <code
      className={cn(
        "rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-xs text-accent-bright",
        className,
      )}
    >
      {children}
    </code>
  ),
};

export function Markdown({ content, className }: MarkdownProps) {
  return (
    <div className={cn("markdown-body min-w-0 break-words", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={MARKDOWN_COMPONENTS}
      >
        {normalizeMarkdown(content)}
      </ReactMarkdown>
    </div>
  );
}
