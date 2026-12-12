import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  listTaskCompletions,
  removeTaskCompletion,
} from "../src/features/planner/offlineTaskStore";
import {
  TodosApiError,
  updateTodoCompletion,
} from "../src/features/planner/todosApi";
import { syncTaskCompletions } from "../src/features/planner/syncTaskCompletions";

vi.mock("../src/features/planner/offlineTaskStore", () => ({
  listTaskCompletions: vi.fn(),
  removeTaskCompletion: vi.fn(),
}));
vi.mock("../src/features/planner/todosApi", async (importOriginal) => ({
  ...(await importOriginal()),
  updateTodoCompletion: vi.fn(),
}));

const first = {
  sequence: 1,
  accountId: "account-a",
  operationId: "operation-a",
  spaceId: "space-a",
  taskId: "task-a",
  expectedRevision: 3,
  done: true,
  createdAt: "2026-11-27T00:00:00Z",
};
const second = {
  ...first,
  sequence: 2,
  operationId: "operation-b",
  taskId: "task-b",
};

beforeEach(() => {
  vi.stubGlobal("navigator", {
    locks: {
      request: vi.fn(async (_name, callback) => callback({})),
    },
  });
  vi.mocked(listTaskCompletions).mockResolvedValue([first, second]);
  vi.mocked(removeTaskCompletion).mockResolvedValue(undefined);
  vi.mocked(updateTodoCompletion).mockResolvedValue({} as never);
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

test("replays in order using stable operation IDs and acknowledges success", async () => {
  expect(await syncTaskCompletions("account-a", "token", () => true)).toEqual({
    synced: 2,
    status: "complete",
  });
  expect(updateTodoCompletion).toHaveBeenNthCalledWith(
    1,
    "token",
    "task-a",
    true,
    {
      operationId: "operation-a",
      expectedRevision: 3,
      accountId: "account-a",
    },
  );
  expect(removeTaskCompletion).toHaveBeenNthCalledWith(1, "account-a", 1);
  expect(removeTaskCompletion).toHaveBeenNthCalledWith(2, "account-a", 2);
});

test.each([
  [401, "authentication"],
  [403, "permission"],
  [404, "not-found"],
  [409, "conflict"],
  [503, "retry"],
] as const)(
  "preserves the queue when the API returns %i",
  async (status, result) => {
    vi.mocked(updateTodoCompletion).mockRejectedValue(
      new TodosApiError(status),
    );
    expect(await syncTaskCompletions("account-a", "token", () => true)).toEqual(
      {
        synced: 0,
        status: result,
      },
    );
    expect(removeTaskCompletion).not.toHaveBeenCalled();
    expect(updateTodoCompletion).toHaveBeenCalledTimes(1);
  },
);

test("does not acknowledge a request if the account changed while it ran", async () => {
  let current = true;
  vi.mocked(updateTodoCompletion).mockImplementation(async () => {
    current = false;
    return {} as never;
  });
  expect(
    await syncTaskCompletions("account-a", "token", () => current),
  ).toEqual({
    synced: 0,
    status: "session-changed",
  });
  expect(removeTaskCompletion).not.toHaveBeenCalled();
});

test("keeps a stale completion and reports the server state for review", async () => {
  vi.mocked(updateTodoCompletion).mockRejectedValue(
    new TodosApiError(409, false),
  );
  expect(
    await syncTaskCompletions("account-a", "token", async () => true),
  ).toEqual({
    synced: 0,
    status: "conflict",
    conflict: { sequence: 1, serverDone: false },
  });
  expect(navigator.locks.request).toHaveBeenCalledWith(
    "horizon-offline-account:account-a",
    expect.any(Function),
  );
  expect(removeTaskCompletion).not.toHaveBeenCalled();
});

test("does not replay without a cross-tab lock", async () => {
  vi.stubGlobal("navigator", {});
  expect(await syncTaskCompletions("account-a", "token", () => true)).toEqual({
    synced: 0,
    status: "unsupported",
  });
  expect(updateTodoCompletion).not.toHaveBeenCalled();
});
