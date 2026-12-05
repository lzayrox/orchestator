import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { AlertCircle } from "lucide-react";
import { ApprovalBanner } from "@/components/ApprovalBanner";
import { ChatThread } from "@/components/ChatThread";
import { CommandForm } from "@/components/CommandForm";
import { DirectChatView } from "@/components/DirectChatView";
import { NewSessionLanding } from "@/components/NewSessionLanding";
import {
  RightDebugDrawer,
  type DebugDrawerTab,
} from "@/components/RightDebugDrawer";
import { SessionHeader } from "@/components/SessionHeader";
import { SessionSidebar } from "@/components/SessionSidebar";
import { useChats } from "@/hooks/useChats";
import { useWorkbench } from "@/hooks/useWorkbench";

export function App() {
  const {
    config,
    updateConfig,
    repoPath,
    updateRepoPath,
    savedProjects,
    addProject,
    removeProject,
    providers,
    providersLoading,
    providersError,
    reloadProviders,
    sessions,
    sessionsLoading,
    sessionsError,
    openingSessionId,
    reloadSessions,
    openSession,
    removeSession,
    runState,
    liveElapsedMs,
    sessionDiff,
    diffLoading,
    approvalBusy,
    approvalError,
    run,
    abort,
    clearRun,
    approve,
    reject,
  } = useWorkbench();

  const { sessionId: routeSessionId, chatId: routeChatId } = useParams<{
    sessionId?: string;
    chatId?: string;
  }>();
  const location = useLocation();
  const navigate = useNavigate();
  const isChatView = location.pathname.startsWith("/chats");
  const lastLoadedRouteIdRef = useRef<string | null>(null);
  const lastLoadedChatIdRef = useRef<string | null>(null);
  const chatScrollRef = useRef<HTMLElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const chatState = useChats({
    config,
    providers,
    onChatCreated: (newChatId) => {
      lastLoadedChatIdRef.current = newChatId;
      void navigate(`/chats/${newChatId}`, { replace: true });
    },
  });

  const [debugTab, setDebugTab] = useState<DebugDrawerTab>("waterfall");
  const [debugOpen, setDebugOpen] = useState(false);
  const [inspectedTurnId, setInspectedTurnId] = useState<string | null>(null);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [routerId, setRouterId] = useState("");
  const [plannerId, setPlannerId] = useState("");
  const [presetGoal, setPresetGoal] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [animateDock, setAnimateDock] = useState(false);

  useEffect(() => {
    if (runState.status === "running") return;

    if (routeSessionId) {
      if (
        routeSessionId !== runState.sessionId &&
        routeSessionId !== lastLoadedRouteIdRef.current
      ) {
        lastLoadedRouteIdRef.current = routeSessionId;
        setInspectedTurnId(null);
        setSelectedSpanId(null);
        void openSession(routeSessionId);
      }
      return;
    }

    lastLoadedRouteIdRef.current = null;
    if (runState.sessionId) {
      setSelectedSpanId(null);
      clearRun();
    }
  }, [
    routeSessionId,
    runState.sessionId,
    runState.status,
    openSession,
    clearRun,
  ]);

  useEffect(() => {
    if (chatState.isStreaming) return;
    if (routeChatId) {
      if (
        routeChatId !== chatState.activeChatId &&
        routeChatId !== lastLoadedChatIdRef.current
      ) {
        lastLoadedChatIdRef.current = routeChatId;
        void chatState.openChat(routeChatId);
      }
      return;
    }
    lastLoadedChatIdRef.current = null;
  }, [
    routeChatId,
    chatState.activeChatId,
    chatState.isStreaming,
    chatState.openChat,
  ]);

  useEffect(() => {
    if (runState.status === "running" && runState.sessionId) {
      lastLoadedRouteIdRef.current = runState.sessionId;
      if (routeSessionId !== runState.sessionId) {
        void navigate(`/sessions/${runState.sessionId}`, { replace: true });
      }
    }
  }, [runState.status, runState.sessionId, routeSessionId, navigate]);

  useLayoutEffect(() => {
    if (!runState.sessionId || runState.status === "running") return;
    const container = chatScrollRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [runState.sessionId]);

  useEffect(() => {
    if (runState.status === "running") {
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [runState.status, runState.activeTurnIndex]);

  const inspectedTurn = inspectedTurnId
    ? (runState.previousTurns.find((t) => t.id === inspectedTurnId) ?? null)
    : null;
  const drawerSpans = inspectedTurn ? inspectedTurn.spans : runState.spans;
  const drawerEvents = inspectedTurn ? inspectedTurn.events : runState.events;
  const drawerDurationMs = inspectedTurn
    ? (inspectedTurn.durationMs ?? 0)
    : (runState.durationMs ?? 0);
  const drawerIsRunning = inspectedTurn ? false : runState.status === "running";

  useEffect(() => {
    if (drawerSpans.length === 0) {
      setSelectedSpanId(null);
      return;
    }
    const exists = drawerSpans.some((s) => s.id === selectedSpanId);
    if (!exists) {
      const synthSpan = drawerSpans.find((s) => s.kind === "synthesis");
      const fallback = drawerSpans[drawerSpans.length - 1];
      setSelectedSpanId((synthSpan ?? fallback)?.id ?? null);
    }
  }, [drawerSpans, selectedSpanId]);

  const selectedSpan =
    drawerSpans.find((s) => s.id === selectedSpanId) ?? null;
  const availableProvidersCount = providers.filter((p) => p.available).length;
  const isLandingView =
    !routeSessionId &&
    runState.status === "idle" &&
    !runState.request &&
    runState.previousTurns.length === 0 &&
    runState.spans.length === 0 &&
    !runState.errorMessage;

  const isAwaitingApproval = runState.status === "awaiting_approval";
  const commandPlaceholder = isAwaitingApproval
    ? "Approve or discard pending changes before sending a follow-up..."
    : runState.sessionId
      ? "Send a follow-up in this session..."
      : "Describe the goal for the orchestrator...";

  const resetToLanding = () => {
    setPresetGoal(null);
    setInspectedTurnId(null);
    setSelectedSpanId(null);
    if (routeSessionId || isChatView) {
      void navigate("/");
    } else {
      lastLoadedRouteIdRef.current = null;
      clearRun();
    }
  };

  const commandFormElement = (
    <CommandForm
      repoPath={repoPath}
      routerId={routerId}
      plannerId={plannerId}
      isRunning={runState.status === "running"}
      disabled={isAwaitingApproval}
      placeholder={commandPlaceholder}
      hasRunData={
        runState.events.length > 0 ||
        runState.spans.length > 0 ||
        runState.previousTurns.length > 0 ||
        runState.errorMessage !== null
      }
      presetGoal={presetGoal}
      onRun={(req) => {
        setAnimateDock(isLandingView);
        setPresetGoal(null);
        setInspectedTurnId(null);
        setSelectedSpanId(null);
        void run(
          runState.sessionId
            ? { ...req, sessionId: runState.sessionId }
            : req,
        );
      }}
      onAbort={abort}
      onClear={resetToLanding}
    />
  );

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink">
      <SessionSidebar
        config={config}
        onSaveConfig={updateConfig}
        routerId={routerId}
        onChangeRouterId={setRouterId}
        plannerId={plannerId}
        onChangePlannerId={setPlannerId}
        providers={providers}
        providersLoading={providersLoading}
        providersError={providersError}
        onReloadProviders={() => void reloadProviders()}
        activeRepoPath={repoPath}
        savedProjects={savedProjects}
        onSelectProject={updateRepoPath}
        onAddProject={(nextPath) => {
          addProject(nextPath);
          if (runState.status === "running") return;
          resetToLanding();
        }}
        onRemoveProject={removeProject}
        onNewSessionForProject={(nextPath) => {
          if (runState.status === "running") return;
          updateRepoPath(nextPath);
          resetToLanding();
        }}
        sessions={sessions}
        loading={sessionsLoading}
        error={sessionsError}
        activeSessionId={runState.sessionId}
        openingSessionId={openingSessionId}
        isRunning={runState.status === "running"}
        panelOpen={sidebarOpen}
        onTogglePanel={() => setSidebarOpen((prev) => !prev)}
        onNewSession={resetToLanding}
        onSelectSession={(sessionId) => {
          if (routeSessionId === sessionId && runState.sessionId === sessionId) {
            return;
          }
          setSelectedSpanId(null);
          if (routeSessionId === sessionId) {
            lastLoadedRouteIdRef.current = sessionId;
            void openSession(sessionId);
          } else {
            void navigate(`/sessions/${sessionId}`);
          }
        }}
        onDeleteSession={(sessionId) => {
          void removeSession(sessionId);
          if (routeSessionId === sessionId) {
            lastLoadedRouteIdRef.current = null;
            void navigate("/", { replace: true });
          }
        }}
        onReload={() => {
          void reloadSessions();
          void chatState.reloadChats();
        }}
        chats={chatState.chats}
        activeChatId={chatState.activeChatId}
        openingChatId={chatState.openingChatId}
        isChatView={isChatView}
        isChatStreaming={chatState.isStreaming}
        onNewChat={() => {
          if (chatState.isStreaming) return;
          lastLoadedChatIdRef.current = null;
          chatState.startNewChat(false);
          void navigate("/chats/new");
        }}
        onSelectChat={(chatId) => {
          if (routeChatId === chatId && chatState.activeChatId === chatId) {
            return;
          }
          if (routeChatId === chatId) {
            lastLoadedChatIdRef.current = chatId;
            void chatState.openChat(chatId);
          } else {
            void navigate(`/chats/${chatId}`);
          }
        }}
        onDeleteChat={(chatId) => {
          void chatState.removeChat(chatId);
          if (routeChatId === chatId) {
            lastLoadedChatIdRef.current = null;
            void navigate("/chats/new", { replace: true });
          }
        }}
      />

      {isChatView ? (
        <DirectChatView
          title={chatState.activeTitle}
          messages={chatState.messages}
          providers={providers}
          modelId={chatState.modelId}
          onChangeModelId={chatState.setModelId}
          reasoningEffort={chatState.reasoningEffort}
          onChangeReasoningEffort={chatState.setReasoningEffort}
          temporary={chatState.temporary}
          onToggleTemporary={() => chatState.setTemporary((prev) => !prev)}
          canToggleTemporary={
            !chatState.activeChatId && chatState.messages.length === 0
          }
          isStreaming={chatState.isStreaming}
          isOpening={Boolean(chatState.openingChatId)}
          error={chatState.streamError}
          streamingContent={chatState.streamingContent}
          streamingThinking={chatState.streamingThinking}
          streamingModelId={chatState.streamingModelId}
          streamingEffort={chatState.streamingEffort}
          onSend={(msg) => void chatState.sendMessage(msg)}
          onAbort={chatState.abortStream}
          onClear={() => {
            lastLoadedChatIdRef.current = null;
            chatState.startNewChat(chatState.temporary);
            if (routeChatId) {
              void navigate("/chats/new", { replace: true });
            }
          }}
        />
      ) : (
        <>
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {isLandingView ? (
          <NewSessionLanding
            repoPath={repoPath}
            availableProvidersCount={availableProvidersCount}
            onSelectPrompt={(text) => setPresetGoal({ id: Date.now(), text })}
          >
            {commandFormElement}
          </NewSessionLanding>
        ) : (
          <>
            <div className={animateDock ? "ui-header-enter" : undefined}>
              <SessionHeader
                runState={runState}
                liveElapsedMs={liveElapsedMs}
                repoPath={repoPath}
              />
            </div>

            <main
              ref={chatScrollRef}
              className="flex flex-1 flex-col overflow-y-auto"
            >
              <div
                key={runState.sessionId ?? "live"}
                className={`ui-session-fade mx-auto mt-auto w-full max-w-4xl space-y-5 px-6 py-6 transition-opacity duration-150 ${
                  openingSessionId ? "opacity-55" : "opacity-100"
                }`}
              >
                <ChatThread
                  runState={runState}
                  liveElapsedMs={liveElapsedMs}
                  onOpenTraces={(turnId) => {
                    setInspectedTurnId(turnId);
                    setDebugTab("waterfall");
                    setDebugOpen(true);
                  }}
                />

                {runState.errorMessage && (
                  <div className="ui-message-enter flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <span className="font-mono">{runState.errorMessage}</span>
                  </div>
                )}

                <div
                  className="ui-collapse-y data-[open=false]:!mt-0 data-[open=false]:pointer-events-none"
                  data-open={runState.status === "awaiting_approval"}
                >
                  <div>
                    <ApprovalBanner
                      diff={sessionDiff}
                      loading={diffLoading}
                      busy={approvalBusy}
                      error={approvalError}
                      onApprove={() => void approve()}
                      onReject={() => void reject()}
                    />
                  </div>
                </div>
                <div ref={chatBottomRef} />
              </div>
            </main>

            <div
              className={`shrink-0 px-6 pb-5 pt-2 ${animateDock ? "ui-composer-dock" : ""}`}
              onAnimationEnd={() => setAnimateDock(false)}
            >
              <div className="mx-auto w-full max-w-4xl">
                {commandFormElement}
              </div>
            </div>
          </>
        )}
      </div>

          <RightDebugDrawer
            open={debugOpen}
            activeTab={debugTab}
            onToggleOpen={() => setDebugOpen((prev) => !prev)}
            onSelectTab={setDebugTab}
            spans={drawerSpans}
            selectedSpan={selectedSpan}
            onSelectSpan={setSelectedSpanId}
            totalDurationMs={drawerDurationMs}
            liveElapsedMs={drawerIsRunning ? liveElapsedMs : drawerDurationMs}
            isRunning={drawerIsRunning}
            events={drawerEvents}
          />
        </>
      )}
    </div>
  );
}
