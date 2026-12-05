import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  ChevronDown,
  ChevronRight,
  Ghost,
  Loader2,
  MessageSquare,
} from "lucide-react";
import type { ChatReasoningEffort } from "@orchestrator/shared";
import type { LocalChatMessage } from "@/hooks/useChats";
import type { ProviderOption } from "@/types/provider";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";
import { ChatComposer } from "./ChatComposer";
import { CopyButton, Markdown, SelectMenu } from "./ui";

interface DirectChatViewProps {
  title: string;
  messages: LocalChatMessage[];
  providers: ProviderOption[];
  modelId: string;
  onChangeModelId: (value: string) => void;
  reasoningEffort: ChatReasoningEffort | "";
  onChangeReasoningEffort: (value: ChatReasoningEffort | "") => void;
  temporary: boolean;
  onToggleTemporary: () => void;
  canToggleTemporary: boolean;
  isStreaming: boolean;
  isOpening: boolean;
  error: string | null;
  streamingContent: string;
  streamingThinking: string;
  streamingModelId: string | null;
  streamingEffort?: ChatReasoningEffort;
  onSend: (message: string) => void;
  onAbort: () => void;
  onClear: () => void;
}

const REASONING_OPTIONS = [
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
];

function ThinkingBlock({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  const [open, setOpen] = useState(streaming);

  useEffect(() => {
    if (streaming) setOpen(true);
  }, [streaming]);

  return (
    <div className="mb-2.5 rounded-lg border border-line/80 bg-canvas/70">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-xs font-medium text-ink-muted transition hover:text-ink"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        )}
        <Brain
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            streaming ? "animate-pulse text-accent-bright" : "text-ink-faint",
          )}
        />
        <span>{streaming ? "Thinking..." : "Thought process"}</span>
      </button>
      {open && (
        <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap border-t border-line/60 px-3 py-2 font-mono text-xs leading-relaxed text-ink-subtle">
          {text}
        </pre>
      )}
    </div>
  );
}

export function DirectChatView({
  title,
  messages,
  providers,
  modelId,
  onChangeModelId,
  reasoningEffort,
  onChangeReasoningEffort,
  temporary,
  onToggleTemporary,
  canToggleTemporary,
  isStreaming,
  isOpening,
  error,
  streamingContent,
  streamingThinking,
  streamingModelId,
  streamingEffort,
  onSend,
  onAbort,
  onClear,
}: DirectChatViewProps) {
  const [draft, setDraft] = useState("");
  const [animateDock, setAnimateDock] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const apiModelOptions = providers
    .filter((p) => p.kind === "api" && p.available)
    .map((p) => ({
      value: p.id,
      label: p.model,
      group: p.group,
    }));

  const isLanding = messages.length === 0 && !isStreaming;
  const menuPlacement = isLanding ? "bottom" : "top";
  const userTurnCount = messages.filter((m) => m.role === "user").length;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streamingContent, streamingThinking]);

  const handleSubmit = () => {
    const cleaned = draft.trim();
    if (!cleaned || !modelId || isStreaming) return;
    setAnimateDock(isLanding);
    setDraft("");
    onSend(cleaned);
  };

  const composerElement = (
    <ChatComposer
      value={draft}
      onChange={setDraft}
      onSubmit={handleSubmit}
      onAbort={onAbort}
      onClear={onClear}
      isRunning={isStreaming}
      disabled={isStreaming}
      canSubmit={Boolean(draft.trim() && modelId)}
      showClear={messages.length > 0}
      clearTitle="Start a fresh chat"
      submitTitle="Send message (Enter)"
      submitAriaLabel="Send message"
      abortTitle="Stop streaming"
      abortAriaLabel="Stop streaming"
      placeholder={
        modelId
          ? `Message ${modelId}...`
          : "Select an available API model above..."
      }
      toolbar={
        <>
          <div
            className={cn(
              "w-52",
              isStreaming && "pointer-events-none opacity-60",
            )}
          >
            <SelectMenu
              value={modelId}
              onChange={onChangeModelId}
              options={apiModelOptions}
              placeholder="Select API model"
              placement={menuPlacement}
              size="sm"
            />
          </div>

          <div
            className={cn(
              "w-36",
              isStreaming && "pointer-events-none opacity-60",
            )}
          >
            <SelectMenu
              value={reasoningEffort}
              onChange={(val) =>
                onChangeReasoningEffort(val as ChatReasoningEffort | "")
              }
              options={REASONING_OPTIONS}
              placeholder="Reasoning: auto"
              placement={menuPlacement}
              size="sm"
            />
          </div>

          {canToggleTemporary && (
            <>
              <span className="h-3.5 w-px bg-line" />
              <button
                type="button"
                disabled={isStreaming}
                onClick={onToggleTemporary}
                aria-pressed={temporary}
                title="Temporary chat (will not be saved to database)"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-all disabled:pointer-events-none disabled:opacity-50",
                  temporary
                    ? "chip-neon-amber"
                    : "border-transparent text-ink-muted hover:bg-surface-elevated/50 hover:text-ink-secondary",
                )}
              >
                <Ghost className="h-3.5 w-3.5 shrink-0" />
                <span>Temporary</span>
              </button>
            </>
          )}
        </>
      }
    />
  );

  if (isLanding) {
    return (
      <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,oklch(62%_0.21_264/0.11),transparent_70%)]" />

        <div
          className={cn(
            "relative z-10 flex w-full max-w-2xl flex-col items-center space-y-5 transition-opacity duration-150",
            isOpening ? "opacity-50" : "opacity-100",
          )}
        >
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/75 px-3 py-1 font-mono text-xs text-ink-secondary">
              {temporary ? (
                <Ghost className="h-3.5 w-3.5 text-amber-300" />
              ) : (
                <MessageSquare className="h-3.5 w-3.5 text-accent-soft" />
              )}
              <span>{temporary ? "Temporary chat" : "Direct Model Chat"}</span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/75 px-3 py-1 font-mono text-xs text-ink-muted">
              <span
                className={
                  apiModelOptions.length > 0
                    ? "h-1.5 w-1.5 rounded-full bg-emerald-400"
                    : "h-1.5 w-1.5 rounded-full bg-amber-400"
                }
              />
              <span>
                {apiModelOptions.length}{" "}
                {apiModelOptions.length === 1
                  ? "API model ready"
                  : "API models ready"}
              </span>
            </span>
          </div>

          <div className="w-full">{composerElement}</div>

          {error && (
            <div className="flex w-full items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span className="font-mono">{error}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className={animateDock ? "ui-header-enter" : undefined}>
        <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/60 px-5 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate text-sm font-semibold tracking-tight text-ink">
              {temporary ? "Temporary chat" : title}
            </h1>
            {userTurnCount > 1 && (
              <span className="shrink-0 rounded-md border border-line bg-canvas/80 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                {userTurnCount} turns
              </span>
            )}
            {temporary && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                <Ghost className="h-3 w-3" />
                Not saved
              </span>
            )}
          </div>
        </header>
      </div>

      <main className="flex flex-1 flex-col overflow-y-auto">
        <div
          className={cn(
            "mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-6 py-6 transition-opacity duration-150",
            isOpening ? "opacity-50" : "opacity-100",
          )}
        >
          {messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[82%] whitespace-pre-wrap rounded-2xl border border-line bg-surface-elevated/85 px-4 py-2.5 text-sm leading-relaxed text-ink">
                    {msg.content}
                  </div>
                </div>
              );
            }

            const metaParts = [
              msg.modelId,
              msg.reasoningEffort
                ? `reasoning: ${msg.reasoningEffort}`
                : null,
              msg.durationMs !== undefined
                ? formatDuration(msg.durationMs)
                : null,
              msg.usage
                ? `${msg.usage.totalTokens.toLocaleString()} tok`
                : null,
              msg.tokensPerSecond ? `${msg.tokensPerSecond} tok/s` : null,
            ].filter(Boolean);

            return (
              <div key={msg.id} className="space-y-1.5">
                {msg.thinking && <ThinkingBlock text={msg.thinking} />}
                <div className="text-sm leading-relaxed text-ink">
                  <Markdown content={msg.content || "_(empty response)_"} />
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="font-mono text-xs text-ink-faint">
                    {metaParts.join(" · ")}
                  </span>
                  <CopyButton text={msg.content} />
                </div>
              </div>
            );
          })}

          {isStreaming && (
            <div className="space-y-1.5">
              {streamingThinking && (
                <ThinkingBlock text={streamingThinking} streaming />
              )}
              {streamingContent ? (
                <div className="text-sm leading-relaxed text-ink">
                  <Markdown content={streamingContent} />
                </div>
              ) : (
                !streamingThinking && (
                  <div className="flex items-center gap-2 text-xs text-ink-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-bright" />
                    <span>
                      Waiting for {streamingModelId ?? modelId}
                      {streamingEffort ? ` (${streamingEffort})` : ""}...
                    </span>
                  </div>
                )
              )}
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span className="font-mono">{error}</span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </main>

      <div
        className={cn(
          "shrink-0 px-6 pb-5 pt-2",
          animateDock && "ui-composer-dock",
        )}
        onAnimationEnd={() => setAnimateDock(false)}
      >
        <div className="mx-auto w-full max-w-3xl">{composerElement}</div>
      </div>
    </div>
  );
}
