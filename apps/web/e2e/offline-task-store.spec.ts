import { expect, test } from "@playwright/test";

test("offline Task storage isolates accounts and durably orders commands", async ({
  page,
}) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const legacySpace = {
      id: "legacy-space",
      name: "Legacy Space",
      role: "Owner",
      members: 1,
      tone: "personal",
      icon: "person",
    };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("horizon-offline-tasks", 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("snapshots", { keyPath: "accountId" });
        const commands = db.createObjectStore("completions", {
          keyPath: "sequence",
          autoIncrement: true,
        });
        commands.createIndex("accountId", "accountId");
        commands.createIndex("accountOperation", ["accountId", "operationId"], {
          unique: true,
        });
        commands.createIndex("accountTask", ["accountId", "taskId"], {
          unique: true,
        });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction("snapshots", "readwrite");
        transaction.objectStore("snapshots").put({
          accountId: "legacy-account",
          savedAt: "2026-11-27T12:00:00Z",
          spaces: [legacySpace],
          tasks: [],
          lists: [],
          tasksNextOffset: null,
          listsNextOffset: null,
        });
        transaction.oncomplete = () => {
          db.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });
    const path = "/src/features/planner/offlineTaskStore.ts";
    const store = await import(/* @vite-ignore */ path);
    const snapshot = {
      accountId: "account-a",
      savedAt: "2026-11-27T12:00:00Z",
      spaces: [
        {
          id: "space-b",
          name: "Space B",
          role: "Editor",
          members: 2,
          tone: "home",
          icon: "home",
        },
        {
          id: "space-a",
          name: "Space A",
          role: "Owner",
          members: 1,
          tone: "personal",
          icon: "person",
        },
      ],
    };
    const command = {
      accountId: "account-a",
      operationId: "operation-1",
      spaceId: "space-a",
      taskId: "task-a",
      expectedRevision: 4,
      done: true,
      createdAt: "2026-11-27T12:00:00Z",
    };
    await store.savePlannerSnapshots({
      ...snapshot,
      calendar: {
        events: [
          { id: "event-a", space: "space-a", title: "Offline event", day: 0 },
        ],
        nextOffset: null,
      },
    });
    await store.savePlannerSnapshots({
      ...snapshot,
      todos: {
        tasks: [],
        lists: [],
        tasksNextOffset: 1,
        listsNextOffset: null,
      },
    });
    const migrated = await store.readTaskSnapshots("legacy-account");
    await store.enqueueTaskCompletion(command);
    await store.enqueueTaskCompletion({
      ...command,
      operationId: "operation-2",
      taskId: "task-b",
    });
    await store.enqueueTaskCompletion({
      ...command,
      accountId: "account-b",
    });
    let duplicateRejected = false;
    try {
      await store.enqueueTaskCompletion(command);
    } catch {
      duplicateRejected = true;
    }
    const a = await store.listTaskCompletions("account-a");
    await store.removeTaskCompletion("account-b", a[0].sequence);
    const aAfterOtherAccountRemoval =
      await store.listTaskCompletions("account-a");
    const saved = await store.readTaskSnapshots("account-a");
    const otherSnapshot = await store.readTaskSnapshots("account-b");
    await store.clearOfflineTasks("account-a");
    await store.clearOfflineTasks("legacy-account");
    return {
      migrated,
      duplicateRejected,
      operationIds: a.map((item: { operationId: string }) => item.operationId),
      aAfterOtherAccountRemoval: aAfterOtherAccountRemoval.length,
      saved,
      otherSnapshot: otherSnapshot ?? null,
      aAfterClear: await store.listTaskCompletions("account-a"),
      bAfterClear: await store.listTaskCompletions("account-b"),
      savedAfterClear: await store.readTaskSnapshots("account-a"),
    };
  });
  expect(result.duplicateRejected).toBe(true);
  expect(result.operationIds).toEqual(["operation-1", "operation-2"]);
  expect(result.aAfterOtherAccountRemoval).toBe(2);
  expect(result.migrated).toHaveLength(1);
  expect(result.migrated[0].spaceId).toBe("legacy-space");
  expect(
    result.saved.find((item: { spaceId: string }) => item.spaceId === "space-a")
      .calendar.events,
  ).toEqual([expect.objectContaining({ title: "Offline event" })]);
  expect(
    result.saved.find((item: { spaceId: string }) => item.spaceId === "space-b")
      .calendar.events,
  ).toEqual([]);
  expect(
    result.saved
      .sort(
        (left: { spaceOrder: number }, right: { spaceOrder: number }) =>
          left.spaceOrder - right.spaceOrder,
      )
      .map((item: { spaceId: string }) => item.spaceId),
  ).toEqual(["space-b", "space-a"]);
  expect(
    result.saved.every(
      (item: { accountId: string }) => item.accountId === "account-a",
    ),
  ).toBe(true);
  expect(result.otherSnapshot).toEqual([]);
  expect(result.aAfterClear).toEqual([]);
  expect(result.bAfterClear).toHaveLength(1);
  expect(result.savedAfterClear).toEqual([]);
});
