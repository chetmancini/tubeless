import { shortId } from "./format.js";
import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { type StudioApi, createStudioApi } from "./transport.js";
import { StudioDataController } from "./data-controller.js";
import type { PipelineRunStudioCommand } from "../shared/protocol.js";
import { commandDescription, errorMessage } from "./components/common.js";
import { useStudioDialog } from "./dialog.js";
import { RunCrumbs } from "./components/runs.js";
import { RunsView } from "./components/run-page.js";
import { ActivityPage } from "./components/activity-overview.js";
import { QuickSearch } from "./components/quick-search.js";
import { LaunchModal } from "./components/launch.js";
import { runAgainTarget } from "./launch-form.js";
import { PipelinePage } from "./components/pipeline.js";
import { Rail } from "./components/rail.js";
import { latestStatus, pipelineCatalog } from "./pipeline-catalog.js";
import { parseStudioRoute, studioPage, studioRouteUrl, type StudioRoute } from "../shared/route.js";
import { ClearHistoryButton, ClearHistoryModal } from "./components/maintenance.js";
import { pipelineFromHistory, scopeForRun } from "./navigation.js";
import { STUDIO_HISTORY_QUERY_LIMIT } from "../shared/limits.js";
import { STUDIO_MOUNT_META, STUDIO_ROOT_ID } from "../shared/page-shell.js";

function connectionPresentation(connected: boolean) {
  return {
    className: `connection-dot${connected ? "" : " lost"}`,
    label: connected ? "Connected" : "Connection lost",
  };
}

export function StudioAccessNotice({ status, href }: { status: 401 | 403; href: string }) {
  return (
    <main class="workspace">
      <div role="alert">
        <h1>{status === 401 ? "Sign in to continue" : "Access denied"}</h1>
        <p>
          {status === 401
            ? "Your access has expired. Open Studio again to sign in through your application."
            : "Your account cannot access this Studio. Open Studio again after your access is restored."}
        </p>
        <a href={href}>Open Studio again</a>
      </div>
    </main>
  );
}

const POLL_INTERVAL_MS = 1200;

interface NavigationOptions {
  replace?: boolean;
  acceptedLaunch?: boolean;
  /** A transient filter, kept out of the address bar. */
  query?: string;
}

function StudioApp({ api }: { api: StudioApi }) {
  const initialRoute = useMemo(() => parseStudioRoute(window.location.href), []);
  const dataController = useMemo(
    () =>
      new StudioDataController(api, {
        runId: initialRoute.runId ?? null,
        pipelineId: initialRoute.pipelineId,
      }),
    [api, initialRoute]
  );
  const [route, setRoute] = useState<StudioRoute>(initialRoute);
  const [data, setData] = useState(() => dataController.getState());
  const { accessDenied, connected, historyQuery, selection, manualRefreshing, snapshot } = data;
  const [commands, setCommands] = useState<PipelineRunStudioCommand[]>([]);
  const [commandsLoaded, setCommandsLoaded] = useState(false);
  const [canCancel, setCanCancel] = useState(false);
  const [canClearHistory, setCanClearHistory] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const { dialog, formOpen, closeDialog, openLaunch, openSearch, openClearHistory } =
    useStudioDialog(Boolean(accessDenied));
  const [toast, setToast] = useState("");
  const [nowMs, setNowMs] = useState(Date.now);

  useEffect(() => {
    setData(dataController.getState());
    return dataController.subscribe(setData);
  }, [dataController]);

  useEffect(() => () => dataController.dispose(), [dataController]);

  useEffect(() => {
    if (accessDenied) {
      setCommands([]);
      setCanCancel(false);
      setCanClearHistory(false);
      closeDialog();
      setToast("");
      return;
    }
    void api
      .loadCommands()
      .then((loaded) => {
        if (!dataController.getState().accessDenied) setCommands(loaded);
      })
      .catch((error: unknown) => {
        if (!dataController.getState().accessDenied) setToast(errorMessage(error));
      })
      .finally(() => {
        if (!dataController.getState().accessDenied) setCommandsLoaded(true);
      });
    void api
      .loadCapabilities()
      .then((capabilities) => {
        if (dataController.getState().accessDenied) return;
        setCanCancel(capabilities.canCancel);
        setCanClearHistory(capabilities.canClearHistory);
      })
      .catch((error: unknown) => {
        if (!dataController.getState().accessDenied) setToast(errorMessage(error));
      });
    dataController.refresh();
    let interval: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      dataController.refresh();
      setNowMs(Date.now());
    };
    const start = () => {
      interval ??= setInterval(tick, POLL_INTERVAL_MS);
    };
    const stop = () => {
      if (interval !== undefined) clearInterval(interval);
      interval = undefined;
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        stop();
        return;
      }
      tick();
      start();
    };
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [accessDenied, api, dataController]);

  const applyRoute = (next: StudioRoute, { acceptedLaunch, query }: NavigationOptions = {}) => {
    if (acceptedLaunch) dataController.openAcceptedRun(next);
    else dataController.setNavigation(next, query);
    setRoute(next);
  };

  useEffect(() => {
    const onPopState = () => applyRoute(parseStudioRoute(window.location.href));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [dataController]);

  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(""), 4200);
    return () => clearTimeout(timeout);
  }, [toast]);

  const catalog = useMemo(
    () => pipelineCatalog(commands, snapshot?.pipelines ?? []),
    [commands, snapshot?.pipelines]
  );

  /** Move between pages; tab and drawer changes replace the entry instead of adding one. */
  const navigate = (next: StudioRoute, options: NavigationOptions = {}) => {
    if (dataController.getState().accessDenied) return;
    const href = studioRouteUrl(window.location.href, next);
    if (href !== window.location.href) {
      if (options.replace) window.history.replaceState(null, "", href);
      else window.history.pushState(null, "", href);
    }
    applyRoute(next, options);
  };
  const showToast = (message: string) => {
    if (!dataController.getState().accessDenied) setToast(message);
  };
  const copyRunLink = async (runId: string) => {
    try {
      await navigator.clipboard.writeText(studioRouteUrl(window.location.href, { runId }));
      showToast("Run link copied");
    } catch {
      showToast("Could not copy run link. Copy the address from your browser instead.");
    }
  };
  const cancelRun = async (runId: string) => {
    if (dataController.getState().accessDenied || !canCancel || cancelling) return;
    setCancelling(true);
    try {
      await api.cancelRun(runId);
      showToast("Run cancelled · " + shortId(runId));
      dataController.cancellationAccepted();
    } catch (caught) {
      showToast(errorMessage(caught));
    } finally {
      setCancelling(false);
    }
  };

  if (accessDenied) return <StudioAccessNotice status={accessDenied} href={window.location.href} />;

  const page = studioPage(route);
  const connection = connectionPresentation(connected);
  const { pipelines, byId } = catalog;
  const pipeline = route.pipelineId
    ? (byId.get(route.pipelineId) ??
      pipelineFromHistory(route.pipelineId, snapshot, data.snapshotQuery))
    : undefined;
  const detail = selection.status === "ready" ? selection.detail : undefined;
  const runPipelineId =
    detail?.run.pipelineId ??
    (selection.status === "loading" ? selection.summary?.pipelineId : undefined);
  const runPipeline = runPipelineId ? byId.get(runPipelineId) : undefined;
  const rerun = runAgainTarget(detail, commands);
  const launchTarget = rerun?.command ?? (page === "run" ? runPipeline : pipeline)?.command;
  const launchCommand = launchTarget ?? commands[0];
  const listCurrent = data.snapshotQuery === historyQuery;
  const roots = (listCurrent && snapshot?.runs) || [];
  const matchingRuns = listCurrent ? (snapshot?.matchingRootCount ?? 0) : 0;
  const pipelineName = (pipelineId: string) => byId.get(pipelineId)?.name ?? pipelineId;
  const openRun = (runId: string, stepId?: string, pipelineId?: string) =>
    navigate({
      pipelineId: scopeForRun(runId, route.pipelineId, roots, detail, pipelineId),
      runId,
      stepId,
    });
  const onPage = (offset: number) =>
    dataController.setHistoryQuery({ query: historyQuery.query, offset });
  const pageUnavailable =
    page === "pipeline" &&
    commandsLoaded &&
    snapshot !== null &&
    listCurrent &&
    pipeline === undefined;
  const heading =
    page === "activity"
      ? { title: "Activity", lede: snapshot ? "" : "Loading history…" }
      : page === "pipeline"
        ? {
            title: pipeline?.name ?? route.pipelineId ?? "",
            lede: pipeline?.command
              ? commandDescription(pipeline.command)
              : "Recorded pipeline · launch it from the CLI or register a command to run it here.",
          }
        : { title: runPipeline?.name ?? runPipelineId ?? "Run", lede: "" };
  const search = (
    <input
      class="search"
      type="search"
      value={historyQuery.query}
      maxLength={STUDIO_HISTORY_QUERY_LIMIT}
      placeholder="Search runs"
      aria-label="Filter runs"
      onInput={(event) =>
        dataController.setHistoryQuery({ query: event.currentTarget.value.trim() })
      }
    />
  );

  return (
    <>
      <div class="shell" inert={formOpen}>
        <Rail
          catalog={catalog}
          route={route}
          runPipelineId={runPipelineId}
          runningCount={snapshot?.activeRunCount ?? 0}
          onSearch={openSearch}
          onNavigate={navigate}
          footer={
            <>
              <div class="connection">
                <i class={connection.className} aria-hidden="true" />
                <span>{connection.label}</span>
              </div>
              {canClearHistory && (
                <ClearHistoryButton snapshot={snapshot} onOpen={openClearHistory} />
              )}
            </>
          }
        />
        <main class="workspace">
          {page === "run" && detail && (
            <RunCrumbs
              detail={detail}
              summary={selection.status === "ready" ? selection.summary : undefined}
              onOpenPipeline={(pipelineId) => navigate({ pipelineId })}
              onOpenRun={openRun}
              pipelineName={pipelineName}
            />
          )}
          <header class="topbar">
            <div class="topbar-copy">
              <h1>
                {page === "pipeline" && pipeline && (
                  <i class={`rail-dot ${latestStatus(pipeline.summary)}`} aria-hidden="true" />
                )}
                {heading.title}
              </h1>
              {heading.lede && <p class="lede">{heading.lede}</p>}
            </div>
            <div class="toolbar">
              {((page === "activity" && route.history) || (page === "pipeline" && !route.tab)) &&
                search}
              <button
                class={`icon-button${manualRefreshing ? " spinning" : ""}`}
                type="button"
                title="Refresh now"
                aria-label="Refresh now"
                onClick={() => dataController.refresh(true)}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                >
                  <path d="M16.5 7A7 7 0 1 0 17 11" />
                  <path d="M16.5 3v4h-4" />
                </svg>
              </button>
              {launchCommand && (
                <button
                  class="primary-button"
                  title={launchTarget && `Run ${launchTarget.name}${rerun ? " again" : ""}`}
                  onClick={() => openLaunch(launchCommand.id, rerun?.previous)}
                >
                  {!launchTarget ? "Run pipeline" : rerun ? "Run again" : "Run"}
                </button>
              )}
            </div>
          </header>
          {snapshot && page === "activity" && (
            <ActivityPage
              snapshot={snapshot}
              pipelines={pipelines}
              history={route.history === true}
              onLaunch={openLaunch}
              listCurrent={listCurrent}
              filtering={historyQuery.query !== ""}
              nowMs={nowMs}
              pipelineName={pipelineName}
              href={window.location.href}
              onNavigate={navigate}
              onPage={onPage}
            />
          )}
          {snapshot && page === "pipeline" && pipeline && (
            <PipelinePage
              api={api}
              pipeline={pipeline}
              tab={route.tab}
              onTab={(tab) => navigate({ pipelineId: pipeline.pipelineId, tab }, { replace: true })}
              runs={roots}
              listLoading={!listCurrent}
              matchingRunCount={matchingRuns}
              offset={snapshot.offset}
              onPage={onPage}
              nowMs={nowMs}
              onOpenRun={(runId) => navigate({ pipelineId: pipeline.pipelineId, runId })}
              definitions={snapshot.definitions.filter(
                (definition) => definition.pipelineId === pipeline.pipelineId
              )}
            />
          )}
          {pageUnavailable && (
            <div class="sheet">
              <div class="unavailable-run">
                <strong>Pipeline unavailable</strong>
                <p>
                  This pipeline is not registered and has no recorded runs in this Studio. The link
                  may refer to another store, or its history was cleared.
                </p>
                <code>{route.pipelineId}</code>
                <button class="secondary-button" type="button" onClick={() => navigate({})}>
                  Open Activity
                </button>
              </div>
            </div>
          )}
          {snapshot && page === "run" && (
            <RunsView
              historyId={snapshot.historyId}
              commands={commands}
              api={api}
              pipelineId={route.pipelineId}
              pipelineName={pipelineName}
              listLoading={!listCurrent}
              search={search}
              filtering={historyQuery.query !== ""}
              offset={snapshot.offset}
              matchingRootCount={matchingRuns}
              onPage={onPage}
              canCancel={canCancel}
              cancelling={cancelling}
              liveRunIds={snapshot.liveRunIds ?? []}
              nowMs={nowMs}
              onCancel={(id) => void cancelRun(id)}
              onCopyLink={(id) => void copyRunLink(id)}
              onSelect={(runId, pipelineId) => openRun(runId, undefined, pipelineId)}
              roots={roots}
              selection={selection}
              latestRunId={roots[0]?.runId}
              totalRunCount={snapshot.runCount}
              stepId={route.stepId}
              onSelectStep={(stepId) =>
                navigate({ ...route, stepId: stepId ?? undefined }, { replace: true })
              }
            />
          )}
        </main>
      </div>
      {dialog?.kind === "search" && (
        <QuickSearch
          catalog={catalog}
          live={snapshot?.activeRootRuns ?? []}
          nowMs={nowMs}
          onClose={closeDialog}
          onSelect={(next, query) => navigate(next, { query })}
        />
      )}
      {dialog?.kind === "launch" && (
        <LaunchModal
          api={api}
          commands={commands}
          commandId={dialog.commandId}
          previousLaunch={dialog.previous}
          onClose={closeDialog}
          onLaunched={(runId, commandId) => {
            if (dataController.getState().accessDenied) return;
            closeDialog();
            navigate({ pipelineId: commandId, runId }, { acceptedLaunch: true });
            showToast("Run accepted · " + shortId(runId));
          }}
        />
      )}
      {dialog?.kind === "clear" && snapshot && (
        <ClearHistoryModal
          api={api}
          snapshot={snapshot}
          onClose={closeDialog}
          onCleared={(eventCount) => {
            if (dataController.getState().accessDenied) return;
            closeDialog();
            showToast("Cleared " + eventCount + " recorded event" + (eventCount === 1 ? "" : "s"));
            dataController.historyCleared();
          }}
        />
      )}
      {toast && (
        <div class="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}

export function initStudio(): void {
  const root = document.getElementById(STUDIO_ROOT_ID);
  if (!(root instanceof HTMLElement)) throw new Error(`Missing #${STUDIO_ROOT_ID}`);
  const mount = document.querySelector<HTMLMetaElement>(
    `meta[name="${STUDIO_MOUNT_META}"]`
  )?.content;
  render(<StudioApp api={createStudioApi(fetch, mount)} />, root);
}
