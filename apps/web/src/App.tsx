import { useCallback, useEffect, useState } from "react";
import { AuthScreen } from "./features/auth/AuthScreen";
import { useAuth } from "./features/auth/useAuth";
import type { AuthState } from "./features/auth/useAuth";
import { PlannerShell } from "./features/planner/PlannerShell";
import { usePlannerApp } from "./features/planner/usePlannerApp";
import { authDebug } from "./features/auth/authDebug";
import {
  checkServiceReadiness,
  type ServiceReadiness,
} from "./shared/api/health";
import { OfflineTasks } from "./features/planner/OfflineTasks";
import { listTaskCompletions } from "./features/planner/offlineTaskStore";
import { withOfflineAccountLock } from "./features/auth/offlineSession";
import {
  listMySpaceJoinRequests,
  requestSpaceJoin,
  type SpaceJoinRequest,
} from "./features/planner/membersApi";

function AuthenticatedJoinRequest({ authState }: { authState: AuthState }) {
  const accessToken = authState.tokens!.accessToken;
  const [path, setPath] = useState(window.location.pathname);
  const [joinRequests, setJoinRequests] = useState<SpaceJoinRequest[]>([]);
  const navigate = useCallback((to: string) => {
    window.history.pushState({}, "", to);
    setPath(window.location.pathname);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void listMySpaceJoinRequests(accessToken, controller.signal)
      .then((requests) => {
        if (!controller.signal.aborted) setJoinRequests(requests);
      })
      .catch(() => {
        if (!controller.signal.aborted) setJoinRequests([]);
      });
    return () => controller.abort();
  }, [accessToken]);

  const submitRequest = async (linkId: string) => {
    try {
      const request = await requestSpaceJoin(accessToken, linkId);
      setJoinRequests((current) => [
        request,
        ...current.filter((item) => item.id !== request.id),
      ]);
      return request;
    } catch {
      return null;
    }
  };

  return (
    <AuthScreen
      path={path}
      auth={authState}
      navigate={navigate}
      joinRequests={joinRequests}
      requestJoinAccess={submitRequest}
    />
  );
}

function UnauthenticatedApp({ authState }: { authState: AuthState }) {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const updatePath = () => setPath(window.location.pathname);
    window.addEventListener("popstate", updatePath);
    return () => window.removeEventListener("popstate", updatePath);
  }, []);
  const navigate = useCallback((to: string) => {
    window.history.pushState({}, "", to);
    setPath(window.location.pathname);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);

  return (
    <AuthScreen
      path={path === "/auth/complete" ? path : "/welcome"}
      auth={authState}
      navigate={navigate}
    />
  );
}

function AuthenticatedPlanner({
  authState,
  readiness,
}: {
  authState: AuthState;
  readiness: ServiceReadiness | "checking";
}) {
  const appState = usePlannerApp(
    authState.tokens!.accessToken,
    authState.account,
    readiness,
  );
  return <PlannerShell appState={appState} authState={authState} />;
}

function OfflineAwarePlanner({ authState }: { authState: AuthState }) {
  const account = authState.account ?? authState.offlineAccount;
  const [readiness, setReadiness] = useState<ServiceReadiness | "checking">(
    () => (navigator.onLine ? "checking" : "unavailable"),
  );
  const [connectionCheck, setConnectionCheck] = useState(0);
  const [queue, setQueue] = useState<{
    accountId: string;
    readiness: typeof readiness;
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
    return authState.tokens ? (
      <AuthenticatedPlanner
        key="loading-account"
        authState={authState}
        readiness={readiness}
      />
    ) : (
      <UnauthenticatedApp authState={authState} />
    );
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
  return (
    <AuthenticatedPlanner
      key={account.id}
      authState={authState}
      readiness={readiness}
    />
  );
}

export function App() {
  const authState = useAuth();
  const [route, setRoute] = useState(
    () => window.location.pathname + window.location.search,
  );
  useEffect(() => {
    const updateRoute = () =>
      setRoute(window.location.pathname + window.location.search);
    window.addEventListener("popstate", updateRoute);
    return () => window.removeEventListener("popstate", updateRoute);
  }, []);
  useEffect(() => {
    authDebug("app-state", {
      mode: authState.restoring
        ? "restoring"
        : authState.tokens
          ? "authenticated"
          : "unauthenticated",
      hasTokens: Boolean(authState.tokens),
      path: window.location.pathname,
    });
  }, [authState.restoring, Boolean(authState.tokens)]);

  if (authState.restoring) {
    return (
      <main className="welcome-card auth-card" role="status">
        Restoring your Horizon session…
      </main>
    );
  }
  const [pathname, search] = route.split("?");
  const isJoinRequestRoute =
    pathname === "/welcome" &&
    Boolean(new URLSearchParams(search ?? "").get("join"));
  return authState.tokens ? (
    isJoinRequestRoute ? (
      <AuthenticatedJoinRequest authState={authState} />
    ) : (
      <OfflineAwarePlanner authState={authState} />
    )
  ) : authState.offlineAccount ? (
    <OfflineAwarePlanner authState={authState} />
  ) : (
    <UnauthenticatedApp authState={authState} />
  );
}
