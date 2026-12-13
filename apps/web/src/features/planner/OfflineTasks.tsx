import { useEffect, useRef, useState } from "react";
import type { AuthAccount } from "../auth/api";
import type { AuthState } from "../auth/useAuth";
import {
  isOfflineAccountCurrent,
  subscribeOfflineAccountChange,
  withOfflineAccountLock,
} from "../auth/offlineSession";
import {
  enqueueTaskCompletion,
  listTaskCompletions,
  readTaskSnapshots,
  removeTaskCompletion,
  type OfflineTaskSnapshot,
  type StoredTaskCompletion,
} from "./offlineTaskStore";
import {
  syncTaskCompletions,
  type TaskSyncResult,
} from "./syncTaskCompletions";
import { Button, Icon, SpaceGlyph, SpacePill } from "../../shared/ui";
import { PageHeader, TaskCompletionButton } from "./components/TimelineRows";
import type { EventItem } from "./domain";
import "./offlinePlanner.css";
import { PlannerEmpty, PlannerLoading } from "./components/PlannerContentState";

function eventSchedule(event: EventItem) {
  if (event.allDay && event.startDate) {
    const date = new Date(`${event.startDate}T12:00:00`);
    return `${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · All day`;
  }
  if (!event.startsAt) return event.time;
  return new Date(event.startsAt).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function OfflineTasks({
  account,
  auth,
  online,
  onSynchronized,
  onCheckConnection,
}: {
  account: AuthAccount;
  auth: AuthState;
  online: boolean;
  onSynchronized: () => void;
  onCheckConnection: () => void;
}) {
  const [snapshots, setSnapshots] = useState<OfflineTaskSnapshot[]>([]);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [pending, setPending] = useState<StoredTaskCompletion[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState<number | null>(null);
  const [conflict, setConflict] = useState<TaskSyncResult["conflict"]>();
  const [selectedSpaceId, setSelectedSpaceId] = useState(
    () => window.location.pathname.match(/^\/spaces\/([^/]+)/)?.[1] ?? "",
  );
  const active = useRef(true);
  const connectionDetails = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const details = connectionDetails.current;
      if (details?.open && !event.composedPath().includes(details))
        details.open = false;
    }

    function dismissOnEscape(event: KeyboardEvent) {
      const details = connectionDetails.current;
      if (event.key !== "Escape" || !details?.open) return;
      event.preventDefault();
      details.open = false;
      details.querySelector("summary")?.focus();
    }

    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, []);

  async function load() {
    try {
      const [saved, commands] = await Promise.all([
        readTaskSnapshots(account.id),
        listTaskCompletions(account.id),
      ]);
      const current = await isOfflineAccountCurrent(account.id);
      if (!active.current) return;
      setSnapshots(current ? saved : []);
      setPending(current ? commands : []);
      setStorageUnavailable(false);
    } catch {
      if (active.current) {
        setStorageUnavailable(true);
        setMessage("Offline data is unavailable on this device.");
      }
    } finally {
      if (active.current) setLoading(false);
    }
  }

  useEffect(() => {
    active.current = true;
    void load();
    const unsubscribe = subscribeOfflineAccountChange(() => void load());
    return () => {
      active.current = false;
      unsubscribe();
    };
  }, [account.id]);

  async function sync() {
    if (!auth.tokens || auth.account?.id !== account.id || busy) return;
    setBusy(true);
    const result = await syncTaskCompletions(
      account.id,
      auth.tokens.accessToken,
      async () => active.current && (await isOfflineAccountCurrent(account.id)),
    ).catch((): TaskSyncResult => ({ synced: 0, status: "retry" }));
    if (!active.current) return;
    setConflict(result.conflict);
    await load();
    setBusy(false);
    if (result.status === "complete") {
      onSynchronized();
    } else {
      setMessage(
        result.status === "conflict"
          ? "A Task changed elsewhere. Review the saved and server states, then discard the stale change to continue."
          : result.status === "permission" || result.status === "not-found"
            ? "A pending Task is no longer accessible. Discard the change to continue."
            : result.status === "authentication"
              ? "Your session needs to be restored before changes can sync."
              : result.status === "unsupported"
                ? "This browser cannot safely coordinate synchronization across tabs."
                : "Changes are still saved on this device. Try syncing again.",
      );
    }
  }

  useEffect(() => {
    if (online && auth.account && auth.tokens && !loading && pending.length)
      void sync();
  }, [online, auth.account?.id, Boolean(auth.tokens), loading]);

  useEffect(() => {
    if (online && !auth.account && auth.offlineAccount) auth.retrySession?.();
  }, [online, auth.account?.id, auth.offlineAccount?.id]);

  async function queue(taskId: string) {
    const task = snapshots
      .flatMap((item) => item.tasks)
      .find((item) => item.id === taskId);
    const spaceSnapshot = snapshots.find(
      (item) => item.spaceId === task?.space,
    );
    const space = spaceSnapshot?.space;
    if (
      !task ||
      !space ||
      space.role === "Viewer" ||
      task.revision === undefined
    )
      return;
    if (!navigator.locks || !crypto.randomUUID) {
      setMessage("Offline editing is unavailable in this browser.");
      return;
    }
    if (online || busy || pending.some((item) => item.taskId === taskId))
      return;
    setBusy(true);
    try {
      const { revision } = task;
      const queued = await withOfflineAccountLock(account.id, async () => {
        if (!active.current || !(await isOfflineAccountCurrent(account.id)))
          return false;
        const [saved, commands] = await Promise.all([
          readTaskSnapshots(account.id),
          listTaskCompletions(account.id),
        ]);
        const latestSpaceSnapshot = saved.find(
          (item) => item.spaceId === task.space,
        );
        if (
          latestSpaceSnapshot?.savedAt !== spaceSnapshot?.savedAt ||
          commands.some((item) => item.taskId === taskId)
        )
          return false;
        await enqueueTaskCompletion({
          accountId: account.id,
          operationId: crypto.randomUUID(),
          spaceId: task.space,
          taskId,
          expectedRevision: revision,
          done: !task.done,
          createdAt: new Date().toISOString(),
        });
        return true;
      });
      await load();
      setMessage(
        queued
          ? "Task change saved on this device. It will sync when connected."
          : "The saved To-dos or session changed. Review the latest state before trying again.",
      );
    } catch {
      setMessage("The change could not be saved on this device.");
    } finally {
      if (active.current) setBusy(false);
    }
  }

  async function discardChange(sequence: number) {
    if (busy) return;
    setBusy(true);
    try {
      const discarded = await withOfflineAccountLock(account.id, async () => {
        if (!active.current || !(await isOfflineAccountCurrent(account.id)))
          return false;
        const commands = await listTaskCompletions(account.id);
        if (!commands.some((item) => item.sequence === sequence)) return false;
        await removeTaskCompletion(account.id, sequence);
        return true;
      });
      setDiscard(null);
      if (conflict?.sequence === sequence) setConflict(undefined);
      await load();
      setMessage(
        discarded
          ? "Pending change discarded."
          : "This change is no longer available to discard.",
      );
    } catch {
      setMessage("The pending change could not be discarded.");
    } finally {
      if (active.current) setBusy(false);
    }
  }

  function reviewPendingChange(command: StoredTaskCompletion) {
    return (
      <>
        {conflict?.sequence === command.sequence && (
          <span>
            On the server: {conflict.serverDone ? "Completed" : "Open"}. Your
            pending change: {command.done ? "Completed" : "Open"}.
          </span>
        )}
        {discard === command.sequence ? (
          <div className="offline-review">
            Discard this unsynced change?
            <div className="offline-actions">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void discardChange(command.sequence)}
              >
                Discard change
              </Button>
              <Button variant="quiet" onClick={() => setDiscard(null)}>
                Keep change
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="quiet" onClick={() => setDiscard(command.sequence)}>
            Review pending change
          </Button>
        )}
      </>
    );
  }

  const orderedSnapshots = [...snapshots].sort(
    (left, right) => left.spaceOrder - right.spaceOrder,
  );
  const selected = orderedSnapshots.find(
    (item) => item.spaceId === selectedSpaceId,
  );
  const visible = selected ? [selected] : orderedSnapshots;
  const events = visible
    .flatMap((saved) =>
      (saved.calendar?.events ?? []).map((event) => ({
        event,
        space: saved.space,
      })),
    )
    .sort((left, right) =>
      (left.event.startsAt ?? "").localeCompare(right.event.startsAt ?? ""),
    );
  const hasTasks = visible.some((saved) => saved.tasks.length > 0);
  const supportsOfflineCompletion =
    !!navigator.locks && typeof crypto.randomUUID === "function";
  const canCompleteOffline =
    !storageUnavailable &&
    supportsOfflineCompletion &&
    visible.some(
      (saved) =>
        saved.space.role !== "Viewer" &&
        saved.tasks.some((task) => task.revision !== undefined),
    );
  const hasCalendarDownload = visible.some((saved) => saved.calendar);
  const visibleTaskIds = new Set(
    storageUnavailable
      ? []
      : visible.flatMap((saved) => saved.tasks.map((task) => task.id)),
  );
  const otherPending = pending.filter(
    (command) => !visibleTaskIds.has(command.taskId),
  );

  return (
    <main className="main-content offline-planner">
      <PageHeader
        title="Offline planner"
        action={
          <details className="offline-connection" ref={connectionDetails}>
            <summary
              aria-label={
                online ? "Connection restored" : "Offline connection details"
              }
            >
              <Icon name={online ? "check" : "wifi"} size={20} />
            </summary>
            <div className="offline-connection-panel">
              <strong>
                {online ? "Connection restored" : "You’re offline"}
              </strong>
              <p>
                Downloaded plans stay on this device until you sign out or clear
                browser storage. Anyone using this browser profile may be able
                to see them. Space access may have changed.
              </p>
              {!online && (
                <Button variant="outline" onClick={onCheckConnection}>
                  Check connection
                </Button>
              )}
            </div>
          </details>
        }
      />
      {!online && (
        <div className="connection-banner offline-mode-banner" role="status">
          <b className="offline-mode-title">
            <Icon name="wifi" size={16} />
            You’re offline
          </b>
          <span>
            {canCompleteOffline
              ? "View downloaded plans. Task completions can sync when you reconnect; other changes need a connection."
              : "You can view downloaded plans. Changes need a connection."}
          </span>
        </div>
      )}
      {snapshots.length > 0 && (
        <label className="offline-space">
          <SpaceGlyph space={selected?.space} />
          <select
            aria-label="Switch Space"
            value={selected?.spaceId ?? ""}
            onChange={(event) => setSelectedSpaceId(event.target.value)}
          >
            <option value="">All Spaces</option>
            {orderedSnapshots.map(({ space }) => (
              <option key={space.id} value={space.id}>
                {space.name}
              </option>
            ))}
          </select>
          <Icon name="chevron-down" size={16} />
        </label>
      )}
      {message && (
        <p className="offline-status" role="status">
          {message}
        </p>
      )}
      {auth.error && <p role="alert">{auth.error}</p>}
      {loading && <PlannerLoading label="Loading downloaded plans…" />}
      {!loading && !storageUnavailable && snapshots.length === 0 && (
        <PlannerEmpty
          icon="layers"
          title="No plans downloaded yet"
          description="Open the planner while connected to save plans for later."
          actions={
            !online && (
              <Button variant="outline" onClick={onCheckConnection}>
                Check connection
              </Button>
            )
          }
        />
      )}
      {visible.length > 0 && !storageUnavailable && (
        <div className="offline-sections">
          <section
            className="offline-card"
            aria-labelledby="offline-calendar-title"
          >
            <h2 id="offline-calendar-title">
              <Icon name="calendar" /> Calendar
            </h2>
            {events.length === 0 && (
              <p className="offline-empty">
                {hasCalendarDownload
                  ? "No events in the downloaded Calendar."
                  : "Calendar hasn’t been downloaded. Open the planner while connected."}
              </p>
            )}
            {events.map(({ event, space }) => (
              <div
                className="offline-item"
                key={event.occurrenceId ?? event.id}
              >
                <strong>{event.title}</strong>
                <div className="offline-meta">
                  <span>
                    {eventSchedule(event)}
                    {event.place && ` · ${event.place}`}
                  </span>
                  {!selected && <SpacePill space={space} />}
                </div>
              </div>
            ))}
            {visible.some(
              (saved) => saved.calendar && saved.calendar.nextOffset !== null,
            ) && (
              <p className="offline-empty">
                More Calendar events are available online.
              </p>
            )}
          </section>
          <section
            className="offline-card"
            aria-labelledby="offline-tasks-title"
          >
            <h2 id="offline-tasks-title">
              <Icon name="list" /> To-dos
            </h2>
            {!hasTasks && <p className="offline-empty">No Tasks downloaded.</p>}
            {visible.flatMap((saved) =>
              saved.tasks.map((task) => {
                const command = pending.find((item) => item.taskId === task.id);
                const done = command?.done ?? task.done;
                return (
                  <div className="offline-item" key={task.id}>
                    <div className="offline-task">
                      {saved.space.role === "Viewer" ? (
                        <span
                          className={`check-circle offline-task-indicator ${done ? "checked" : ""}`}
                          role="img"
                          aria-label={done ? "Completed Task" : "Open Task"}
                        >
                          {done && <Icon name="check" size={15} />}
                        </span>
                      ) : (
                        <TaskCompletionButton
                          title={task.title}
                          done={done}
                          disabled={
                            online ||
                            !supportsOfflineCompletion ||
                            busy ||
                            !!command ||
                            task.revision === undefined
                          }
                          onToggle={() => void queue(task.id)}
                        />
                      )}
                      <div>
                        <strong
                          className={done ? "offline-completed" : undefined}
                        >
                          {task.title}
                        </strong>
                        <div className="offline-meta">
                          <span>{task.list}</span>
                          {!selected && <SpacePill space={saved.space} />}
                        </div>
                      </div>
                    </div>
                    {command && (
                      <div className="offline-pending">
                        <span className="offline-meta">
                          <Icon name="clock" size={14} /> Saved on this device,
                          pending sync
                        </span>
                        {reviewPendingChange(command)}
                      </div>
                    )}
                  </div>
                );
              }),
            )}
            {visible.some(
              (saved) =>
                saved.tasksNextOffset !== null ||
                saved.listsNextOffset !== null,
            ) && (
              <p className="offline-empty">More To-dos are available online.</p>
            )}
          </section>
        </div>
      )}
      {otherPending.length > 0 && (
        <section
          className="offline-card"
          aria-labelledby="offline-pending-title"
        >
          <h2 id="offline-pending-title">Pending Task changes</h2>
          {otherPending.map((command) => {
            const saved = snapshots.find(
              (item) => item.spaceId === command.spaceId,
            );
            const task = saved?.tasks.find(
              (item) => item.id === command.taskId,
            );
            return (
              <div className="offline-item" key={command.sequence}>
                <strong>
                  {task?.title ?? "Task not in the downloaded page"}
                </strong>
                {saved && (
                  <div className="offline-meta">
                    <SpacePill space={saved.space} />
                  </div>
                )}
                <div className="offline-pending">
                  {reviewPendingChange(command)}
                </div>
              </div>
            );
          })}
        </section>
      )}
      <footer className="offline-actions">
        {online && auth.account && pending.length > 0 && !conflict && (
          <Button disabled={busy} onClick={() => void sync()}>
            Retry sync
          </Button>
        )}
        {online && !auth.account && (
          <Button onClick={auth.retrySession}>Retry session</Button>
        )}
        {online && pending.length === 0 && auth.account && auth.tokens && (
          <Button onClick={onSynchronized}>Return to planner</Button>
        )}
        <Button
          variant="quiet"
          disabled={busy}
          onClick={() => void auth.signOut()}
        >
          Sign out
        </Button>
      </footer>
    </main>
  );
}
