import { expect, test } from "@playwright/test";

test("offline Task storage isolates accounts and durably orders commands", async ({
  page,
}) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/src/features/planner/offlineTaskStore.ts";
    const store = await import(/* @vite-ignore */ path);
    const snapshot = {
      accountId: "account-a",
      savedAt: "2026-11-27T12:00:00Z",
      tasks: [],
      lists: [],
      tasksNextOffset: 1,
      listsNextOffset: null,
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
    await store.saveTaskSnapshot(snapshot);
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
    const saved = await store.readTaskSnapshot("account-a");
    const otherSnapshot = await store.readTaskSnapshot("account-b");
    await store.clearOfflineTasks("account-a");
    return {
      duplicateRejected,
      operationIds: a.map((item: { operationId: string }) => item.operationId),
      aAfterOtherAccountRemoval: aAfterOtherAccountRemoval.length,
      saved,
      otherSnapshot: otherSnapshot ?? null,
      aAfterClear: await store.listTaskCompletions("account-a"),
      bAfterClear: await store.listTaskCompletions("account-b"),
      savedAfterClear: (await store.readTaskSnapshot("account-a")) ?? null,
    };
  });
  expect(result.duplicateRejected).toBe(true);
  expect(result.operationIds).toEqual(["operation-1", "operation-2"]);
  expect(result.aAfterOtherAccountRemoval).toBe(2);
  expect(result.saved.tasksNextOffset).toBe(1);
  expect(result.otherSnapshot).toBeNull();
  expect(result.aAfterClear).toEqual([]);
  expect(result.bAfterClear).toHaveLength(1);
  expect(result.savedAfterClear).toBeNull();
});
