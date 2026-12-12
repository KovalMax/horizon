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
import { Icon } from "../../shared/ui";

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
  const active = useRef(true);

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
          <span>
            Discard this unsynced change?
            <button
              disabled={busy}
              onClick={() => void discardChange(command.sequence)}
            >
              Discard change
            </button>
            <button onClick={() => setDiscard(null)}>Keep change</button>
          </span>
        ) : (
          <button onClick={() => setDiscard(command.sequence)}>
            Review pending change
          </button>
        )}
      </>
    );
  }

  const orderedSnapshots = [...snapshots].sort(
    (left, right) => left.spaceOrder - right.spaceOrder,
  );

  return (
    <main className="main-content">
      <h1>Offline To-dos</h1>
      <p role="status">
        {online
          ? "Connection restored. Review any pending changes before returning to the planner."
          : "Horizon can’t connect right now. Only Task completion can be changed here."}{" "}
        Cached Space access may be out of date.
      </p>
      <p>
        Downloaded To-dos are kept on this device until you sign out or clear
        this browser’s storage. Someone with access to this browser profile may
        be able to view them. Cached Space access can be out of date.
      </p>
      {orderedSnapshots.map((saved) => (
        <p key={saved.spaceId}>
          {saved.space.name} · Last downloaded:{" "}
          {new Date(saved.savedAt).toLocaleString()}
          {(saved.tasksNextOffset !== null || saved.listsNextOffset !== null) &&
            " · Only the downloaded page is available; more To-dos may be missing."}
        </p>
      ))}
      {message && <p role="alert">{message}</p>}
      {auth.error && <p role="alert">{auth.error}</p>}
      {loading && <p>Loading saved To-dos…</p>}
      {!loading && !storageUnavailable && snapshots.length === 0 && (
        <p>
          No To-dos are saved for offline use on this device. Reconnect and open
          the planner to download them before going offline.
        </p>
      )}
      {!loading && storageUnavailable && (
        <p>
          Browser storage could not be read; it may be unavailable, full, or
          cleared. Reconnect and open the planner to download To-dos again.
          Check this browser’s storage settings and available device space. If
          the problem continues, try another browser or device.
        </p>
      )}
      {orderedSnapshots.map((saved) => (
        <section key={saved.spaceId}>
          <h2>{saved.space.name}</h2>
          {saved.tasks.map((task) => {
            const command = pending.find((item) => item.taskId === task.id);
            const done = command?.done ?? task.done;
            return (
              <div className="task-row" key={task.id}>
                <button
                  className={`check-circle ${done ? "checked" : ""}`}
                  aria-label={
                    done ? `Mark ${task.title} open` : `Complete ${task.title}`
                  }
                  disabled={
                    online ||
                    busy ||
                    !!command ||
                    saved.space.role === "Viewer" ||
                    task.revision === undefined
                  }
                  onClick={() => void queue(task.id)}
                >
                  {done ? <Icon name="check" size={15} /> : null}
                </button>
                <span>
                  {task.title} · {task.list}
                </span>
                {command && <span>Saved on this device, pending sync</span>}
                {command && reviewPendingChange(command)}
              </div>
            );
          })}
        </section>
      ))}
      {pending
        .filter(
          (command) =>
            !snapshots.some((saved) =>
              saved.tasks.some((task) => task.id === command.taskId),
            ),
        )
        .map((command) => (
          <section key={command.sequence}>
            <p>A pending Task is not in the downloaded page.</p>
            {reviewPendingChange(command)}
          </section>
        ))}
      {online && auth.account && pending.length > 0 && !conflict && (
        <button disabled={busy} onClick={() => void sync()}>
          Retry sync
        </button>
      )}
      {!online && <button onClick={onCheckConnection}>Check connection</button>}
      {online && !auth.account && (
        <button onClick={auth.retrySession}>Retry session</button>
      )}
      {online && pending.length === 0 && auth.account && auth.tokens && (
        <button onClick={onSynchronized}>Return to planner</button>
      )}
      <button disabled={busy} onClick={() => void auth.signOut()}>
        Sign out
      </button>
    </main>
  );
}
