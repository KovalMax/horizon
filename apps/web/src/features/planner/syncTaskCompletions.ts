import { listTaskCompletions, removeTaskCompletion } from "./offlineTaskStore";
import { TodosApiError, updateTodoCompletion } from "./todosApi";
import { withOfflineAccountLock } from "../auth/offlineSession";

export type TaskSyncResult = {
  synced: number;
  conflict?: { sequence: number; serverDone: boolean };
  status:
    | "complete"
    | "unsupported"
    | "session-changed"
    | "authentication"
    | "permission"
    | "not-found"
    | "conflict"
    | "retry";
};

/**
 * Synchronize only while the caller can establish the active account. Commands
 * remain durable on all failures; the server deduplicates retries whose
 * response or local acknowledgement was lost.
 */
export async function syncTaskCompletions(
  accountId: string,
  accessToken: string,
  isCurrentAccount: () => boolean | Promise<boolean>,
): Promise<TaskSyncResult> {
  if (!navigator.locks) return { synced: 0, status: "unsupported" };

  return withOfflineAccountLock(
    accountId,
    async (): Promise<TaskSyncResult> => {
      let synced = 0;
      if (!(await isCurrentAccount()))
        return { synced, status: "session-changed" };
      let commands;
      try {
        commands = await listTaskCompletions(accountId);
      } catch {
        return { synced, status: "retry" };
      }
      for (const command of commands) {
        if (!(await isCurrentAccount()))
          return { synced, status: "session-changed" };
        try {
          await updateTodoCompletion(
            accessToken,
            command.taskId,
            command.done,
            {
              operationId: command.operationId,
              expectedRevision: command.expectedRevision,
              accountId,
            },
          );
          if (!(await isCurrentAccount()))
            return { synced, status: "session-changed" };
          await removeTaskCompletion(accountId, command.sequence);
          synced += 1;
        } catch (error) {
          if (error instanceof TodosApiError) {
            if (error.status === 401)
              return { synced, status: "authentication" };
            if (error.status === 403) return { synced, status: "permission" };
            if (error.status === 404) return { synced, status: "not-found" };
            if (error.status === 409) {
              return {
                synced,
                status: "conflict",
                ...(error.serverDone !== undefined && {
                  conflict: {
                    sequence: command.sequence,
                    serverDone: error.serverDone,
                  },
                }),
              };
            }
          }
          return { synced, status: "retry" };
        }
      }
      return { synced, status: "complete" };
    },
  );
}
