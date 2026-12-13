import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { AuthScreen } from "./features/auth/AuthScreen";
import { useAuth } from "./features/auth/useAuth";
import type { AuthState } from "./features/auth/useAuth";
import { PlannerShell } from "./features/planner/PlannerShell";
import { usePlannerApp } from "./features/planner/usePlannerApp";
import { authDebug } from "./features/auth/authDebug";
import type { ServiceReadiness } from "./shared/api/health";
import { OfflineAwarePlanner } from "./features/planner/OfflineAwarePlanner";
import { FirstSignupWelcome } from "./features/planner/FirstSignupWelcome";
import {
  clearWelcomeRecovery,
  readWelcomeDestination,
} from "./features/planner/welcomeRecovery";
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
  const account = authState.account;
  const canRecover =
    account &&
    appState.path !== "/auth/complete" &&
    (account.onboarding_status === "tour_pending" ||
      account.onboarding_status === "handled");
  const destination = canRecover ? readWelcomeDestination(account.id) : null;
  const { go, path } = appState;
  useLayoutEffect(() => {
    if (!account || !destination) return;
    if (window.location.pathname + window.location.search !== destination)
      go(destination);
    clearWelcomeRecovery(account.id);
  }, [account, destination, go]);
  if (destination && path !== destination) return null;
  if (
    appState.path !== "/auth/complete" &&
    authState.account?.onboarding_status === "welcome_pending" &&
    authState.finishWelcome
  ) {
    return (
      <FirstSignupWelcome
        key={authState.account.id}
        account={authState.account}
        state={appState}
        finishWelcome={authState.finishWelcome}
        signOut={authState.signOut}
      />
    );
  }
  return (
    <PlannerShell
      key={authState.account?.id}
      appState={appState}
      authState={authState}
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
  if (authState.tokens && isJoinRequestRoute)
    return <AuthenticatedJoinRequest authState={authState} />;
  if (!authState.tokens && !authState.offlineAccount)
    return <UnauthenticatedApp authState={authState} />;
  return (
    <OfflineAwarePlanner
      authState={authState}
      renderAuthenticated={(readiness) => (
        <AuthenticatedPlanner
          key={authState.account?.id}
          authState={authState}
          readiness={readiness}
        />
      )}
      renderUnauthenticated={() => <UnauthenticatedApp authState={authState} />}
    />
  );
}
