import { useEffect, useState, type ReactNode } from "react";
import type { AuthState } from "../auth/useAuth";
import {
  isOfflineAccountCurrent,
  withOfflineAccountLock,
} from "../auth/offlineSession";
import { listTaskCompletions } from "./offlineTaskStore";
import { OfflineTasks } from "./OfflineTasks";
import {
  checkServiceReadiness,
  type ServiceReadiness,
} from "../../shared/api/health";

type Readiness = ServiceReadiness | "checking";

export function OfflineAwarePlanner({
  authState,
  renderAuthenticated,
  renderUnauthenticated,
}: {
  authState: AuthState;
  renderAuthenticated: (readiness: Readiness) => ReactNode;
  renderUnauthenticated: () => ReactNode;
}) {
  const account = authState.account ?? authState.offlineAccount;
  const [readiness, setReadiness] = useState<Readiness>(() =>
    navigator.onLine ? "checking" : "unavailable",
  );
  const [connectionCheck, setConnectionCheck] = useState(0);
  const [queue, setQueue] = useState<{
    accountId: string;
    readiness: Readiness;
    hasPending: boolean;
  }>();

  useEffect(() => {
    let controller: AbortController | undefined;
    const update = () => {
      controller?.abort();
      if (!navigator.onLine) setReadiness("unavailable");
      controller = new AbortController();
      const signal = controller.signal;
      void checkServiceReadiness(
        AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      )
        .then((status) => {
          if (!signal.aborted) setReadiness(status);
        })
        .catch(() => {
          if (!signal.aborted) setReadiness("unavailable");
        });
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("focus", update);
    const timer = window.setInterval(update, 30_000);
    return () => {
      controller?.abort();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("focus", update);
      window.clearInterval(timer);
    };
  }, [connectionCheck]);

  useEffect(() => {
    if (!account) return;
    let active = true;
    const readQueue = () => listTaskCompletions(account.id);
    void (
      navigator.locks
        ? withOfflineAccountLock(account.id, readQueue)
        : readQueue()
    )
      .then((commands) => {
        if (active)
          setQueue({
            accountId: account.id,
            readiness,
            hasPending: commands.length > 0,
          });
      })
      .catch(() => {
        if (active)
          setQueue({ accountId: account.id, readiness, hasPending: false });
      });
    return () => {
      active = false;
    };
  }, [account?.id, readiness]);

  if (!account)
    return authState.tokens
      ? renderAuthenticated(readiness)
      : renderUnauthenticated();

  const pending = queue?.accountId === account.id ? queue : undefined;
  if (
    readiness === "unavailable" ||
    !authState.account ||
    !authState.tokens ||
    pending?.hasPending ||
    pending?.readiness === "unavailable"
  ) {
    return (
      <OfflineTasks
        key={account.id}
        account={account}
        auth={authState}
        online={readiness === "available"}
        onCheckConnection={() => setConnectionCheck((attempt) => attempt + 1)}
        onSynchronized={() =>
          setQueue({ accountId: account.id, readiness, hasPending: false })
        }
      />
    );
  }

  return renderAuthenticated(readiness);
}
