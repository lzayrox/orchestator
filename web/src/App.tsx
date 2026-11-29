import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { ApprovalBanner } from "./components/ApprovalBanner";
import { ChatThread } from "./components/ChatThread";
import { CommandForm } from "./components/CommandForm";
import {
  RightDebugDrawer,
  type DebugDrawerTab,
} from "./components/RightDebugDrawer";
import { SessionHeader } from "./components/SessionHeader";
import { SessionSidebar } from "./components/SessionSidebar";
import { useWorkbench } from "./hooks/useWorkbench";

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

  const [debugTab, setDebugTab] = useState<DebugDrawerTab>("waterfall");
  const [debugOpen, setDebugOpen] = useState(false);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [routerId, setRouterId] = useState("");
  const [plannerId, setPlannerId] = useState("");

  useEffect(() => {
    if (runState.spans.length === 0) {
      setSelectedSpanId(null);
      return;
    }
    const exists = runState.spans.some((s) => s.id === selectedSpanId);
    if (!exists) {
      const synthSpan = runState.spans.find((s) => s.kind === "synthesis");
      const fallback = runState.spans[runState.spans.length - 1];
      setSelectedSpanId((synthSpan ?? fallback)?.id ?? null);
    }
  }, [runState.spans, selectedSpanId]);

  const selectedSpan =
    runState.spans.find((s) => s.id === selectedSpanId) ?? null;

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
          setSelectedSpanId(null);
          clearRun();
        }}
        onRemoveProject={removeProject}
        onNewSessionForProject={(nextPath) => {
          updateRepoPath(nextPath);
          setSelectedSpanId(null);
          clearRun();
        }}
        sessions={sessions}
        loading={sessionsLoading}
        error={sessionsError}
        activeSessionId={runState.sessionId}
        openingSessionId={openingSessionId}
        isRunning={runState.status === "running"}
        panelOpen={sidebarOpen}
        onTogglePanel={() => setSidebarOpen((prev) => !prev)}
        onNewSession={() => {
          setSelectedSpanId(null);
          clearRun();
        }}
        onSelectSession={(sessionId) => {
          setSelectedSpanId(null);
          void openSession(sessionId);
        }}
        onDeleteSession={(sessionId) => void removeSession(sessionId)}
        onReload={() => void reloadSessions()}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <SessionHeader
          runState={runState}
          liveElapsedMs={liveElapsedMs}
          repoPath={repoPath}
        />

        <main className="flex flex-1 flex-col overflow-y-auto">
          <div className="mx-auto mt-auto w-full max-w-4xl space-y-5 px-6 py-6">
            <ChatThread
              runState={runState}
              liveElapsedMs={liveElapsedMs}
              onOpenTraces={() => {
                setDebugTab("waterfall");
                setDebugOpen(true);
              }}
            />

            {runState.errorMessage && (
              <div className="flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span className="font-mono">{runState.errorMessage}</span>
              </div>
            )}

            {runState.status === "awaiting_approval" && (
              <ApprovalBanner
                diff={sessionDiff}
                loading={diffLoading}
                busy={approvalBusy}
                error={approvalError}
                onApprove={() => void approve()}
                onReject={() => void reject()}
              />
            )}
          </div>
        </main>

        <div className="shrink-0 px-6 pb-5 pt-2">
          <div className="mx-auto w-full max-w-4xl">
            <CommandForm
              repoPath={repoPath}
              routerId={routerId}
              plannerId={plannerId}
              isRunning={runState.status === "running"}
              hasRunData={
                runState.events.length > 0 ||
                runState.spans.length > 0 ||
                runState.errorMessage !== null
              }
              onRun={(req) => {
                setSelectedSpanId(null);
                void run(req);
              }}
              onAbort={abort}
              onClear={() => {
                setSelectedSpanId(null);
                clearRun();
              }}
            />
          </div>
        </div>
      </div>

      <RightDebugDrawer
        open={debugOpen}
        activeTab={debugTab}
        onToggleOpen={() => setDebugOpen((prev) => !prev)}
        onSelectTab={setDebugTab}
        spans={runState.spans}
        selectedSpan={selectedSpan}
        onSelectSpan={setSelectedSpanId}
        totalDurationMs={runState.durationMs ?? 0}
        liveElapsedMs={liveElapsedMs}
        isRunning={runState.status === "running"}
        events={runState.events}
      />
    </div>
  );
}
