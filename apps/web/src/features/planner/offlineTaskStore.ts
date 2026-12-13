import type { EventItem, Space, TaskItem } from "./domain";
import type { ApiTaskList } from "./todosApi";

type CalendarDownload = { events: EventItem[]; nextOffset: number | null };

/** A downloaded snapshot for one account and one Space. */
export type OfflineTaskSnapshot = {
  accountId: string;
  spaceId: string;
  spaceOrder: number;
  savedAt?: string;
  space: Space;
  tasks: TaskItem[];
  lists: ApiTaskList[];
  tasksNextOffset: number | null;
  listsNextOffset: number | null;
  calendar?: CalendarDownload;
};

/** Only data already returned by the API; never include authentication tokens. */
export type OfflinePlannerDownload = {
  accountId: string;
  savedAt: string;
  spaces: Space[];
  tasks: TaskItem[];
  lists: ApiTaskList[];
  tasksNextOffset: number | null;
  listsNextOffset: number | null;
};

export type PendingTaskCompletion = {
  accountId: string;
  operationId: string;
  spaceId: string;
  taskId: string;
  expectedRevision: number;
  done: boolean;
  createdAt: string;
};

export type StoredTaskCompletion = PendingTaskCompletion & { sequence: number };

const databaseName = "horizon-offline-tasks";
const snapshots = "spaceSnapshots";
const legacySnapshots = "snapshots";
const completions = "completions";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(databaseName, 3);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const oldVersion = (event as IDBVersionChangeEvent).oldVersion;
      if (oldVersion === 0) {
        const snapshotStore = db.createObjectStore(snapshots, {
          keyPath: ["accountId", "spaceId"],
        });
        snapshotStore.createIndex("accountId", "accountId");
        const queue = db.createObjectStore(completions, {
          keyPath: "sequence",
          autoIncrement: true,
        });
        queue.createIndex("accountId", "accountId");
        queue.createIndex("accountOperation", ["accountId", "operationId"], {
          unique: true,
        });
      } else if (oldVersion < 3) {
        const oldStore = request.transaction!.objectStore(legacySnapshots);
        const oldRecords = oldStore.getAll();
        const snapshotStore = db.createObjectStore(snapshots, {
          keyPath: ["accountId", "spaceId"],
        });
        snapshotStore.createIndex("accountId", "accountId");
        oldRecords.onsuccess = () => {
          for (const old of oldRecords.result as OfflinePlannerDownload[]) {
            for (const [spaceOrder, space] of old.spaces.entries()) {
              snapshotStore.put({
                accountId: old.accountId,
                spaceId: space.id,
                spaceOrder,
                savedAt: old.savedAt,
                space,
                tasks: old.tasks.filter((task) => task.space === space.id),
                lists: old.lists.filter((list) => list.space_id === space.id),
                tasksNextOffset: old.tasksNextOffset,
                listsNextOffset: old.listsNextOffset,
              } satisfies OfflineTaskSnapshot);
            }
          }
          db.deleteObjectStore(legacySnapshots);
        };
      }
      const queue = request.transaction!.objectStore(completions);
      if (!queue.indexNames.contains("accountTask"))
        queue.createIndex("accountTask", ["accountId", "taskId"], {
          unique: true,
        });
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Offline storage is blocked."));
    };
    request.onsuccess = () => {
      if (blocked) {
        request.result.close();
        return;
      }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

async function transact<T>(
  stores: string[],
  mode: IDBTransactionMode,
  execute: (transaction: IDBTransaction, setResult: (value: T) => void) => void,
): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let result!: T;
    const transaction = db.transaction(stores, mode);
    transaction.oncomplete = () => {
      db.close();
      resolve(result);
    };
    transaction.onabort = () => {
      db.close();
      reject(
        transaction.error ?? new Error("Offline storage was interrupted."),
      );
    };
    try {
      execute(transaction, (value) => {
        result = value;
      });
    } catch (error) {
      transaction.abort();
      db.close();
      reject(error);
    }
  });
}

export function savePlannerSnapshots(
  download: Pick<OfflinePlannerDownload, "accountId" | "spaces" | "savedAt"> & {
    todos?: Omit<OfflinePlannerDownload, "accountId" | "spaces" | "savedAt">;
    calendar?: CalendarDownload;
  },
): Promise<void> {
  return transact([snapshots], "readwrite", (transaction) => {
    const store = transaction.objectStore(snapshots);
    const spaceIds = new Set(download.spaces.map((space) => space.id));
    const cursor = store
      .index("accountId")
      .openKeyCursor(IDBKeyRange.only(download.accountId));
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      const [, spaceId] = item.primaryKey as [string, string];
      if (!spaceIds.has(spaceId)) store.delete(item.primaryKey);
      item.continue();
    };
    for (const [spaceOrder, space] of download.spaces.entries()) {
      const request = store.get([download.accountId, space.id]);
      request.onsuccess = () => {
        const previous = request.result as OfflineTaskSnapshot | undefined;
        const { todos, calendar } = download;
        store.put({
          accountId: download.accountId,
          spaceId: space.id,
          spaceOrder,
          savedAt: todos ? download.savedAt : previous?.savedAt,
          space,
          tasks: todos
            ? todos.tasks.filter((task) => task.space === space.id)
            : (previous?.tasks ?? []),
          lists: todos
            ? todos.lists.filter((list) => list.space_id === space.id)
            : (previous?.lists ?? []),
          tasksNextOffset: todos
            ? todos.tasksNextOffset
            : (previous?.tasksNextOffset ?? null),
          listsNextOffset: todos
            ? todos.listsNextOffset
            : (previous?.listsNextOffset ?? null),
          calendar: calendar
            ? {
                events: calendar.events.filter(
                  (event) => event.space === space.id,
                ),
                nextOffset: calendar.nextOffset,
              }
            : previous?.calendar,
        } satisfies OfflineTaskSnapshot);
      };
    }
  });
}

export function readTaskSnapshots(
  accountId: string,
): Promise<OfflineTaskSnapshot[]> {
  return transact([snapshots], "readonly", (transaction, setResult) => {
    const request = transaction
      .objectStore(snapshots)
      .index("accountId")
      .getAll(accountId);
    request.onsuccess = () => setResult(request.result);
  });
}

export function enqueueTaskCompletion(
  command: PendingTaskCompletion,
): Promise<void> {
  return transact([completions], "readwrite", (transaction) => {
    transaction.objectStore(completions).add(command);
  });
}

export function listTaskCompletions(
  accountId: string,
): Promise<StoredTaskCompletion[]> {
  return transact([completions], "readonly", (transaction, setResult) => {
    const request = transaction
      .objectStore(completions)
      .index("accountId")
      .getAll(accountId);
    request.onsuccess = () => setResult(request.result);
  });
}

export function removeTaskCompletion(
  accountId: string,
  sequence: number,
): Promise<void> {
  return transact([completions], "readwrite", (transaction) => {
    const store = transaction.objectStore(completions);
    const request = store.get(sequence);
    request.onsuccess = () => {
      if (request.result?.accountId === accountId) store.delete(sequence);
    };
  });
}

/** Call only after resolving any pending edits the user wants to keep. */
export function clearOfflineTasks(accountId: string): Promise<void> {
  return transact([snapshots, completions], "readwrite", (transaction) => {
    const snapshotCursor = transaction
      .objectStore(snapshots)
      .index("accountId")
      .openKeyCursor(IDBKeyRange.only(accountId));
    snapshotCursor.onsuccess = () => {
      const cursor = snapshotCursor.result;
      if (!cursor) return;
      transaction.objectStore(snapshots).delete(cursor.primaryKey);
      cursor.continue();
    };
    const request = transaction
      .objectStore(completions)
      .index("accountId")
      .openKeyCursor(IDBKeyRange.only(accountId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      transaction.objectStore(completions).delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

/** Atomically refuse sign-out cleanup if this account still has queued work. */
export function clearSnapshotIfNoPending(accountId: string): Promise<boolean> {
  return transact(
    [snapshots, completions],
    "readwrite",
    (transaction, setResult) => {
      const request = transaction
        .objectStore(completions)
        .index("accountId")
        .count(accountId);
      request.onsuccess = () => {
        const clear = request.result === 0;
        if (clear) {
          const cursor = transaction
            .objectStore(snapshots)
            .index("accountId")
            .openKeyCursor(IDBKeyRange.only(accountId));
          cursor.onsuccess = () => {
            const item = cursor.result;
            if (!item) return;
            transaction.objectStore(snapshots).delete(item.primaryKey);
            item.continue();
          };
        }
        setResult(clear);
      };
    },
  );
}
