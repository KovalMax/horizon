import { useEffect, useState } from "react";
import { emailValidationMessage } from "../../shared/emailValidation";
import {
  AuthApiError,
  finishAccountOnboardingStep,
  getAuthTokens,
  getCurrentAccount,
  hasStoredRefreshToken,
  redeemMagicLink,
  redeemSignInCode,
  requestMagicLink,
  restoreAuthSession,
  revokeCurrentSession,
  setAuthTokens,
  subscribeAuthTokens,
  type AuthAccount,
  type AuthTokens,
} from "./api";
import {
  forgetOfflineAccount,
  hasOfflineAccount,
  readOfflineAccount,
  rememberOfflineAccount,
  setVerifiedOfflineAccount,
  withOfflineAccountLock,
} from "./offlineSession";
import { clearSnapshotIfNoPending } from "../planner/offlineTaskStore";

const pendingChallengeKey = "horizon-pending-sign-in";

function readPendingChallenge(): string | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(pendingChallengeKey) ?? "null",
    );
    return typeof value?.id === "string" && value.expiresAt > Date.now()
      ? value.id
      : null;
  } catch {
    return null;
  }
}

function formatRetryDelay(seconds: number | null): string {
  if (seconds === null) return "a little while";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 2) return "about a minute";
  if (minutes < 60) return `about ${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes
    ? `about ${hours} hour${hours === 1 ? "" : "s"} and ${remainingMinutes} minute${remainingMinutes === 1 ? "" : "s"}`
    : `about ${hours} hour${hours === 1 ? "" : "s"}`;
}

export type AuthState = {
  account: AuthAccount | null;
  offlineAccount: AuthAccount | null;
  tokens: AuthTokens | null;
  requestStatus: "idle" | "sending" | "sent";
  canRedeemCode: boolean;
  redemptionStatus: "idle" | "redeeming" | "failed";
  error: string;
  restoring: boolean;
  requestLink: (email: string, timeZone: string) => Promise<void>;
  redeemCode: (code: string) => Promise<boolean>;
  redeemLink: (token: string) => Promise<boolean>;
  signOut: () => Promise<boolean>;
  retrySession?: () => void;
  resetRequest: () => void;
  finishWelcome?: () => Promise<void>;
  finishTour?: () => Promise<void>;
};

export function useAuth(): AuthState {
  const [account, setAccount] = useState<AuthAccount | null>(null);
  const [offlineAccount, setOfflineAccount] = useState<AuthAccount | null>(
    null,
  );
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [tokens, setTokens] = useState<AuthTokens | null>(null);
  const [challengeId, setChallengeId] = useState(readPendingChallenge);
  const [requestStatus, setRequestStatus] = useState<
    AuthState["requestStatus"]
  >(challengeId ? "sent" : "idle");
  const [redemptionStatus, setRedemptionStatus] =
    useState<AuthState["redemptionStatus"]>("idle");
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(hasStoredRefreshToken);

  function rememberChallenge(id: string | null) {
    setChallengeId(id);
    try {
      if (id) {
        sessionStorage.setItem(
          pendingChallengeKey,
          JSON.stringify({ id, expiresAt: Date.now() + 30 * 60_000 }),
        );
      } else {
        sessionStorage.removeItem(pendingChallengeKey);
      }
    } catch {
      // The current page can still redeem the code if storage is unavailable.
    }
  }

  useEffect(
    () =>
      subscribeAuthTokens((updatedTokens, reason) => {
        setTokens(updatedTokens);
        if (reason === "signed-out") {
          setVerifiedOfflineAccount(null);
          setAccount(null);
          setOfflineAccount(null);
        }
        if (reason === "expired") {
          setVerifiedOfflineAccount(null);
          setAccount(null);
          setOfflineAccount(null);
          setError("Your session expired. Please sign in again.");
        }
      }),
    [],
  );

  useEffect(() => {
    let active = true;
    const restore = async () => {
      try {
        const restoredTokens = await restoreAuthSession();
        if (!active) return;
        if (!restoredTokens) {
          if (hasStoredRefreshToken()) {
            const cachedAccount = await readOfflineAccount();
            if (active && cachedAccount) {
              setOfflineAccount(cachedAccount);
              return;
            }
          }
          setOfflineAccount(null);
          if (hasStoredRefreshToken()) {
            setError(
              "We couldn’t restore your session. Check your connection and refresh this page to try again.",
            );
          }
          return;
        }
        const currentAccount = await getCurrentAccount(
          restoredTokens.accessToken,
        );
        if (!active) return;
        setTokens(getAuthTokens() ?? restoredTokens);
        setVerifiedOfflineAccount(currentAccount.id);
        setAccount(currentAccount);
        setOfflineAccount(null);
        if (restoreAttempt > 0) setError("");
      } catch (failure) {
        if (!active) return;
        setAccount(null);
        if (!(failure instanceof AuthApiError) || failure.status >= 500) {
          const cachedAccount = await readOfflineAccount();
          if (!active) return;
          if (cachedAccount) {
            setOfflineAccount(cachedAccount);
            return;
          }
        }
        setOfflineAccount(null);
        setError(
          "Your session is still available, but we couldn’t load your account. Check your connection and reload this tab to retry.",
        );
      } finally {
        if (active) setRestoring(false);
      }
    };
    void restore();
    return () => {
      active = false;
    };
  }, [restoreAttempt]);

  useEffect(() => {
    if (!account || !tokens || !navigator.locks) return;
    void withOfflineAccountLock(account.id, () =>
      rememberOfflineAccount(account),
    ).catch(() => {});
  }, [account, tokens]);

  const requestLink = async (email: string, timeZone: string) => {
    setRequestStatus("sending");
    setError("");
    try {
      rememberChallenge(await requestMagicLink(email, timeZone));
      setRequestStatus("sent");
    } catch (failure) {
      setRequestStatus("idle");
      const validation =
        failure instanceof AuthApiError
          ? emailValidationMessage(failure.code, email)
          : undefined;
      setError(
        validation ??
          (failure instanceof AuthApiError && failure.status === 429
            ? `Too many sign-in requests were made recently. Please wait ${formatRetryDelay(failure.retryAfterSeconds)} before trying again. This does not affect your account.`
            : failure instanceof AuthApiError && failure.status === 503
              ? "Sign-in email is temporarily unavailable. Your account is safe; please try again later."
              : "We couldn’t send the sign-in link. Please check your connection and try again."),
      );
    }
  };

  const redeem = async (
    exchange: () => Promise<AuthTokens>,
    invalidMessage: string,
  ): Promise<boolean> => {
    setRedemptionStatus("redeeming");
    setError("");
    let redeemedTokens: AuthTokens | null = null;
    try {
      const newTokens = await exchange();
      redeemedTokens = newTokens;
      setVerifiedOfflineAccount(null);
      setAccount(null);
      setAuthTokens(newTokens);
      const currentAccount = await getCurrentAccount(newTokens.accessToken);
      setTokens(getAuthTokens() ?? newTokens);
      setVerifiedOfflineAccount(currentAccount.id);
      setAccount(currentAccount);
      rememberChallenge(null);
      setRedemptionStatus("idle");
      return true;
    } catch (failure) {
      if (redeemedTokens) {
        setTokens(redeemedTokens);
      } else {
        setAuthTokens(null, "signed-out");
        setAccount(null);
      }
      setRedemptionStatus("failed");
      setError(
        redeemedTokens
          ? "Your sign-in succeeded, but we couldn’t load your account. Reload this tab to retry."
          : failure instanceof AuthApiError && failure.status === 401
            ? invalidMessage
            : "We couldn't complete sign-in. Please try again shortly.",
      );
      return false;
    }
  };

  const redeemLink = (token: string) =>
    redeem(
      () => redeemMagicLink(token),
      "This sign-in link is invalid, expired, or already used.",
    );
  const redeemCode = (code: string) =>
    challengeId
      ? redeem(
          () => redeemSignInCode(challengeId, code),
          "This code couldn’t be accepted. Check it or request a new sign-in email.",
        )
      : Promise.resolve(false);

  const signOut = async () => {
    const currentAccount = account ?? offlineAccount;
    const refreshToken = getAuthTokens()?.refreshToken ?? tokens?.refreshToken;
    const clearSession = async () => {
      if (currentAccount && hasOfflineAccount()) {
        if (!(await clearSnapshotIfNoPending(currentAccount.id))) {
          setError("Sync or discard pending Task changes before signing out.");
          return false;
        }
      }
      setAuthTokens(null, "signed-out");
      setVerifiedOfflineAccount(null);
      setTokens(null);
      setAccount(null);
      setOfflineAccount(null);
      forgetOfflineAccount();
      return true;
    };
    try {
      const cleared =
        currentAccount && navigator.locks
          ? await withOfflineAccountLock(currentAccount.id, clearSession)
          : await clearSession();
      if (!cleared) return false;
    } catch {
      setError(
        "Offline data could not be checked. Try again before signing out.",
      );
      return false;
    }
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((worker) => worker?.pushManager?.getSubscription())
        .then((subscription) => subscription?.unsubscribe())
        .catch(() => {});
    }
    setRequestStatus("idle");
    rememberChallenge(null);
    setRedemptionStatus("idle");
    setError("");
    if (!refreshToken) return true;
    try {
      await revokeCurrentSession(refreshToken);
    } catch {
      setError("Signed out here, but the server couldn't revoke this session.");
    }
    return true;
  };

  const resetRequest = () => {
    setRequestStatus("idle");
    rememberChallenge(null);
    setRedemptionStatus("idle");
    setError("");
  };

  const finishOnboardingStep = async (step: "welcome" | "tour") => {
    if (!account || !tokens) throw new AuthApiError(401);
    const status = await finishAccountOnboardingStep(tokens.accessToken, step);
    setAccount((current) =>
      current?.id === account.id &&
      current.onboarding_status === `${step}_pending`
        ? { ...current, onboarding_status: status }
        : current,
    );
  };

  return {
    account,
    offlineAccount,
    tokens,
    requestStatus,
    canRedeemCode: challengeId !== null,
    redemptionStatus,
    error,
    restoring,
    requestLink,
    redeemLink,
    redeemCode,
    signOut,
    retrySession: () => setRestoreAttempt((attempt) => attempt + 1),
    resetRequest,
    finishWelcome: () => finishOnboardingStep("welcome"),
    finishTour: () => finishOnboardingStep("tour"),
  };
}
