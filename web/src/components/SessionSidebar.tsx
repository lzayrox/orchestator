import { useMemo, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Settings,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import type { ChatSummary, Session, SessionStatus } from "@orchestrator/shared";
import type { ConnectionConfig } from "@/types/connection";
import type { ProviderOption } from "@/types/provider";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";
import { normalizeProjectPath, repoBasename } from "@/utils/projectPaths";
import { Button, CountBadge, Input, SelectMenu } from "./ui";

interface SessionSidebarProps {
  config: ConnectionConfig;
  onSaveConfig: (next: ConnectionConfig) => void;
  routerId: string;
  onChangeRouterId: (value: string) => void;
  plannerId: string;
  onChangePlannerId: (value: string) => void;
  providers: ProviderOption[];
  providersLoading: boolean;
  providersError: string | null;
  onReloadProviders: () => void;
  activeRepoPath: string;
  savedProjects: string[];
  onSelectProject: (repoPath: string) => void;
  onAddProject: (repoPath: string) => void;
  onRemoveProject: (repoPath: string) => void;
  onNewSessionForProject: (repoPath: string) => void;
  sessions: Session[];
  loading: boolean;
  error: string | null;
  activeSessionId: string | null;
  openingSessionId: string | null;
  isRunning: boolean;
  panelOpen: boolean;
  onTogglePanel: () => void;
  onNewSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onReload: () => void;
  chats: ChatSummary[];
  activeChatId: string | null;
  openingChatId: string | null;
  isChatView: boolean;
  isChatStreaming: boolean;
  onNewChat: () => void;
  onSelectChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
}

interface ProjectGroup {
  path: string;
  name: string;
  sessions: Session[];
  isSaved: boolean;
}

const STATUS_DOT: Record<SessionStatus, string> = {
  running: "bg-accent-bright animate-pulse",
  awaiting_approval: "bg-amber-400",
  completed: "bg-emerald-400",
  failed: "bg-rose-400",
};

export function SessionSidebar({
  config,
  onSaveConfig,
  routerId,
  onChangeRouterId,
  plannerId,
  onChangePlannerId,
  providers,
  providersLoading,
  providersError,
  onReloadProviders,
  activeRepoPath,
  savedProjects,
  onSelectProject,
  onAddProject,
  onRemoveProject,
  onNewSessionForProject,
  sessions,
  loading,
  error,
  activeSessionId,
  openingSessionId,
  isRunning,
  panelOpen,
  onTogglePanel,
  onNewSession,
  onSelectSession,
  onDeleteSession,
  onReload,
  chats,
  activeChatId,
  openingChatId,
  isChatView,
  isChatStreaming,
  onNewChat,
  onSelectChat,
  onDeleteChat,
}: SessionSidebarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(config.apiUrl);
  const [draftToken, setDraftToken] = useState(config.apiToken);
  const [addingProject, setAddingProject] = useState(false);
  const [draftProjectPath, setDraftProjectPath] = useState("");
  const [collapsedProjects, setCollapsedProjects] = useState<
    Record<string, boolean>
  >({});

  const normalizedActiveRepo = normalizeProjectPath(activeRepoPath);

  const projectGroups = useMemo<ProjectGroup[]>(() => {
    const savedSet = new Set(
      savedProjects.map(normalizeProjectPath).filter(Boolean),
    );
    const map = new Map<string, ProjectGroup>();

    const ensure = (rawPath: string) => {
      const path = normalizeProjectPath(rawPath);
      if (!path) return null;
      let group = map.get(path);
      if (!group) {
        group = {
          path,
          name: repoBasename(path),
          sessions: [],
          isSaved: savedSet.has(path),
        };
        map.set(path, group);
      }
      return group;
    };

    if (normalizedActiveRepo) {
      ensure(normalizedActiveRepo);
    }
    for (const saved of savedProjects) {
      ensure(saved);
    }
    for (const session of sessions) {
      const group = ensure(session.repoPath);
      if (!group) continue;
      group.sessions.push(session);
    }

    return Array.from(map.values()).sort((a, b) => {
      const byName = a.name.localeCompare(b.name);
      if (byName !== 0) return byName;
      return a.path.localeCompare(b.path);
    });
  }, [normalizedActiveRepo, savedProjects, sessions]);

  const toggleProjectCollapsed = (path: string) => {
    setCollapsedProjects((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const handleAddProjectSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = normalizeProjectPath(draftProjectPath);
    if (!cleaned) return;
    onAddProject(cleaned);
    setDraftProjectPath("");
    setAddingProject(false);
    setCollapsedProjects((prev) => ({ ...prev, [cleaned]: false }));
  };

  const availableCount = providers.filter((p) => p.available).length;
  const planModelOptions = providers
    .filter((p) => p.available && p.capabilities.canPlan)
    .map((p) => ({
      value: p.id,
      label: p.model,
      group: p.group,
    }));
  const hasModelOverride = Boolean(routerId || plannerId);

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    onSaveConfig({ apiUrl: draftUrl.trim(), apiToken: draftToken.trim() });
    setSettingsOpen(false);
  };

  return (
    <div className="relative flex h-full shrink-0">
      <nav className="flex h-full w-13 shrink-0 flex-col items-center justify-between border-r border-line bg-canvas py-3">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onTogglePanel}
            title={panelOpen ? "Hide sessions" : "Show sessions"}
            aria-label={panelOpen ? "Hide sessions" : "Show sessions"}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-lg transition-all",
              panelOpen
                ? "bg-accent/25 text-accent-bright ring-1 ring-accent/50"
                : "bg-accent/15 text-accent-soft ring-1 ring-accent/25 hover:bg-accent/25 hover:text-accent-bright",
            )}
          >
            <Activity className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={onNewSession}
            title="New orchestrator session"
            aria-label="New orchestrator session"
            className="mt-1 flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-elevated/60 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SquarePen className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={isChatStreaming}
            onClick={onNewChat}
            title="New direct chat"
            aria-label="New direct chat"
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              isChatView
                ? "bg-surface-elevated text-accent-bright"
                : "text-ink-muted hover:bg-surface-elevated/60 hover:text-ink",
            )}
          >
            <MessageSquare className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onReloadProviders}
            title={
              providersError
                ? "Disconnected"
                : `${availableCount}/${providers.length} active models`
            }
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface/60 transition hover:border-line-strong"
          >
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                providersError
                  ? "bg-rose-400 shadow-[0_0_8px_oklch(65%_0.22_15/0.6)]"
                  : availableCount > 0
                    ? "bg-emerald-400 shadow-[0_0_8px_oklch(72%_0.18_155/0.6)]"
                    : "bg-amber-400",
                providersLoading && "animate-pulse",
              )}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              setDraftUrl(config.apiUrl);
              setDraftToken(config.apiToken);
              setSettingsOpen((prev) => !prev);
            }}
            title="Settings & models"
            aria-label="Settings & models"
            className={cn(
              "relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
              settingsOpen
                ? "bg-surface-elevated text-ink"
                : "text-ink-muted hover:bg-surface-elevated/60 hover:text-ink",
            )}
          >
            <Settings className="h-4 w-4" />
            {hasModelOverride && (
              <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent-soft" />
            )}
          </button>
        </div>
      </nav>

      <aside
        data-open={panelOpen}
        aria-hidden={!panelOpen}
        className="ui-drawer-x h-full shrink-0 border-r border-line bg-surface/45"
      >
        <div className="flex h-full w-64 flex-col">
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-line px-3.5">
            <span className="text-sm font-semibold tracking-tight text-ink">
              Orchestrator
            </span>
            <Button
              variant="ghost"
              size="xs"
              onClick={onReload}
              aria-label="Reload sessions"
              className="px-1.5"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", loading && "animate-spin")}
              />
            </Button>
          </div>

          <div className="flex items-center justify-between px-3.5 pb-2 pt-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-ink-subtle">
                Projects
              </span>
              <CountBadge
                count={projectGroups.length}
                className="px-1.5 py-0.5 text-[10px]"
              />
            </div>

            <button
              type="button"
              onClick={() => setAddingProject((prev) => !prev)}
              title="New project"
              aria-label="New project"
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-md transition-colors",
                addingProject
                  ? "bg-surface-elevated text-ink"
                  : "text-ink-muted hover:bg-surface-elevated/60 hover:text-ink",
              )}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          {addingProject && (
            <form
              onSubmit={handleAddProjectSubmit}
              className="mx-2.5 mb-2.5 space-y-2 rounded-lg border border-line bg-canvas/80 p-2.5"
            >
              <Input
                type="text"
                surface="canvas"
                autoFocus
                value={draftProjectPath}
                onChange={(e) => setDraftProjectPath(e.target.value)}
                placeholder="/home/user/Projects/my-repo"
                className="py-1.5 font-mono text-[11px]"
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setAddingProject(false);
                    setDraftProjectPath("");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="xs"
                  disabled={!draftProjectPath.trim()}
                >
                  Add
                </Button>
              </div>
            </form>
          )}

          {error && (
            <div className="mx-3 mb-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
              {error}
            </div>
          )}

          <div className="flex-1 space-y-1.5 overflow-y-auto px-2 pb-4">
            {projectGroups.length === 0 && !loading ? (
              <p className="px-2 py-6 text-center text-xs text-ink-faint">
                Add a project to get started.
              </p>
            ) : (
              projectGroups.map((project) => {
                const isProjectActive = project.path === normalizedActiveRepo;
                const isCollapsed = Boolean(collapsedProjects[project.path]);
                const canRemoveProject =
                  project.sessions.length === 0 &&
                  project.isSaved &&
                  !isProjectActive;

                return (
                  <div key={project.path} className="space-y-0.5">
                    <div
                      className={cn(
                        "group flex h-8 items-center gap-1 rounded-lg px-2 transition-colors",
                        isProjectActive
                          ? "bg-surface-elevated/75 text-ink"
                          : "text-ink-secondary hover:bg-surface-elevated/45 hover:text-ink",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.path);
                          toggleProjectCollapsed(project.path);
                        }}
                        title={project.path}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3 w-3 shrink-0 text-ink-faint" />
                        ) : (
                          <ChevronDown className="h-3 w-3 shrink-0 text-ink-faint" />
                        )}
                        {isCollapsed ? (
                          <Folder
                            className={cn(
                              "h-3.5 w-3.5 shrink-0",
                              isProjectActive
                                ? "text-accent-soft"
                                : "text-ink-muted",
                            )}
                          />
                        ) : (
                          <FolderOpen
                            className={cn(
                              "h-3.5 w-3.5 shrink-0",
                              isProjectActive
                                ? "text-accent-soft"
                                : "text-ink-muted",
                            )}
                          />
                        )}
                        <span className="truncate text-xs font-medium">
                          {project.name}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto">
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={(event) => {
                            event.stopPropagation();
                            setCollapsedProjects((prev) => ({
                              ...prev,
                              [project.path]: false,
                            }));
                            onNewSessionForProject(project.path);
                          }}
                          title={`New session in ${project.name}`}
                          aria-label={`New session in ${project.name}`}
                          className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-faint transition hover:bg-canvas hover:text-ink disabled:pointer-events-none"
                        >
                          <Plus className="h-3 w-3" />
                        </button>

                        {canRemoveProject && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              onRemoveProject(project.path);
                            }}
                            title={`Remove ${project.name}`}
                            aria-label={`Remove ${project.name}`}
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-faint transition hover:bg-canvas hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {!isCollapsed && (
                      <div className="ml-3.5 space-y-0.5 border-l border-line/70 pl-2">
                        {project.sessions.length === 0 ? (
                          <p className="px-2 py-1 text-[11px] text-ink-faint">
                            No sessions
                          </p>
                        ) : (
                          project.sessions.map((session) => {
                            const isActive = session.id === activeSessionId;
                            const isOpening = session.id === openingSessionId;
                            return (
                              <div
                                key={session.id}
                                className={cn(
                                  "group relative flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors",
                                  isActive
                                    ? "bg-surface-elevated text-ink"
                                    : "text-ink-secondary hover:bg-surface-elevated/50 hover:text-ink",
                                )}
                              >
                                <button
                                  type="button"
                                  disabled={isRunning || isOpening}
                                  onClick={() => onSelectSession(session.id)}
                                  className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left disabled:cursor-not-allowed"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p
                                      className="truncate text-xs font-medium"
                                      title={session.userGoal}
                                    >
                                      {session.title || session.userGoal}
                                    </p>
                                    <p className="truncate font-mono text-[10px] text-ink-faint">
                                      {formatDuration(session.durationMs)}
                                    </p>
                                  </div>

                                  {isOpening ? (
                                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent-bright" />
                                  ) : (
                                    <span
                                      className={cn(
                                        "h-1.5 w-1.5 shrink-0 rounded-full group-hover:hidden",
                                        STATUS_DOT[session.status],
                                      )}
                                    />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  disabled={isRunning && isActive}
                                  title={
                                    isRunning && isActive
                                      ? "Stop the running task before deleting this session"
                                      : "Delete session"
                                  }
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    onDeleteSession(session.id);
                                  }}
                                  aria-label="Delete session"
                                  className="hidden shrink-0 rounded p-1 text-ink-faint transition hover:bg-canvas hover:text-rose-400 group-hover:inline-flex disabled:pointer-events-none disabled:opacity-40"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            <div className="mt-4 border-t border-line/70 pt-3">
              <div className="flex items-center justify-between px-1.5 pb-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-ink-subtle">
                    Chats
                  </span>
                  <CountBadge
                    count={chats.length}
                    className="px-1.5 py-0.5 text-[10px]"
                  />
                </div>

                <button
                  type="button"
                  disabled={isChatStreaming}
                  onClick={onNewChat}
                  title="New direct chat"
                  aria-label="New direct chat"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-elevated/60 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {chats.length === 0 ? (
                <p className="px-2 py-2 text-[11px] text-ink-faint">
                  No direct chats yet.
                </p>
              ) : (
                <div className="space-y-0.5">
                  {chats.map((chat) => {
                    const isActive = isChatView && chat.id === activeChatId;
                    const isOpening = chat.id === openingChatId;
                    return (
                      <div
                        key={chat.id}
                        className={cn(
                          "group relative flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors",
                          isActive
                            ? "bg-surface-elevated text-ink"
                            : "text-ink-secondary hover:bg-surface-elevated/50 hover:text-ink",
                        )}
                      >
                        <button
                          type="button"
                          disabled={isChatStreaming || isOpening}
                          onClick={() => onSelectChat(chat.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed"
                        >
                          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
                          <div className="min-w-0 flex-1">
                            <p
                              className="truncate text-xs font-medium"
                              title={chat.title}
                            >
                              {chat.title}
                            </p>
                            <p className="truncate font-mono text-[10px] text-ink-faint">
                              {chat.modelId}
                            </p>
                          </div>
                          {isOpening && (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent-bright" />
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isChatStreaming && isActive}
                          title="Delete chat"
                          aria-label="Delete chat"
                          onClick={(event) => {
                            event.stopPropagation();
                            onDeleteChat(chat.id);
                          }}
                          className="hidden shrink-0 rounded p-1 text-ink-faint transition hover:bg-canvas hover:text-rose-400 group-hover:inline-flex disabled:pointer-events-none disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </aside>

      {settingsOpen && (
        <form
          onSubmit={handleSave}
          className="ui-popover-enter absolute bottom-3 left-15 z-40 w-80 space-y-3 rounded-xl border border-line-strong bg-surface/95 p-3.5 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-ink">
              Settings
            </span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="rounded p-0.5 text-ink-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-2">
            <div className="space-y-1">
              <span className="text-[11px] text-ink-muted">
                Router (override)
              </span>
              <SelectMenu
                value={routerId}
                onChange={onChangeRouterId}
                options={planModelOptions}
              />
            </div>

            <div className="space-y-1">
              <span className="text-[11px] text-ink-muted">
                Planner (override)
              </span>
              <SelectMenu
                value={plannerId}
                onChange={onChangePlannerId}
                options={planModelOptions}
              />
            </div>
          </div>

          <div className="border-t border-line pt-2.5 space-y-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-ink-muted">API Base URL</span>
              <Input
                type="text"
                surface="canvas"
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder="http://localhost:3001"
                className="py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-ink-muted">API Token</span>
              <Input
                type="password"
                surface="canvas"
                value={draftToken}
                onChange={(e) => setDraftToken(e.target.value)}
                placeholder="Bearer token"
                className="py-1.5 font-mono text-xs"
              />
            </label>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="font-mono text-[11px] text-ink-muted">
              {providersError
                ? "Disconnected"
                : `${availableCount}/${providers.length} models`}
            </span>
            <Button type="submit" variant="primary" size="xs">
              Save
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
