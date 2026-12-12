import type { Space, TaskItem } from "./domain";
import type { ApiTaskList } from "./todosApi";

/** Only data already returned by the API; never include authentication tokens. */
export type OfflineTaskSnapshot = {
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
const snapshots = "snapshots";
const completions = "completions";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(databaseName, 2);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion === 0) {
        db.createObjectStore(snapshots, { keyPath: "accountId" });
        const queue = db.createObjectStore(completions, {
          keyPath: "sequence",
          autoIncrement: true,
        });
        queue.createIndex("accountId", "accountId");
        queue.createIndex("accountOperation", ["accountId", "operationId"], {
          unique: true,
        });
      }
      request
        .transaction!.objectStore(completions)
        .createIndex("accountTask", ["accountId", "taskId"], { unique: true });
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

export function saveTaskSnapshot(snapshot: OfflineTaskSnapshot): Promise<void> {
  return transact([snapshots], "readwrite", (transaction) => {
    transaction.objectStore(snapshots).put(snapshot);
  });
}

export function readTaskSnapshot(
  accountId: string,
): Promise<OfflineTaskSnapshot | undefined> {
  return transact([snapshots], "readonly", (transaction, setResult) => {
    const request = transaction.objectStore(snapshots).get(accountId);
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
    transaction.objectStore(snapshots).delete(accountId);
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
        if (clear) transaction.objectStore(snapshots).delete(accountId);
        setResult(clear);
      };
    },
  );
}
