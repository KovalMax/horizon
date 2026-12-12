import {
  getAuthTokens,
  hasCurrentStoredSession,
  storedSessionFingerprint,
  type AuthAccount,
} from "./api";

const key = "horizon-offline-account";
let verifiedAccountId: string | null = null;

export function setVerifiedOfflineAccount(accountId: string | null): void {
  verifiedAccountId = accountId;
}

export async function withOfflineAccountLock<T>(
  accountId: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (!navigator.locks)
    throw new Error("Offline storage coordination unavailable.");
  return navigator.locks.request(
    `horizon-offline-account:${accountId}`,
    operation,
  );
}

export async function isOfflineAccountCurrent(
  accountId: string,
): Promise<boolean> {
  return (
    (verifiedAccountId === accountId && hasCurrentStoredSession(accountId)) ||
    (await readOfflineAccount())?.id === accountId
  );
}

/** Associate cached data only after the server has confirmed the account. */
export async function rememberOfflineAccount(
  account: AuthAccount,
): Promise<void> {
  try {
    if (
      verifiedAccountId !== account.id ||
      !hasCurrentStoredSession(account.id)
    )
      return;
    const token = getAuthTokens()?.refreshToken;
    if (!token) return;
    const fingerprint = await storedSessionFingerprint();
    if (
      !fingerprint ||
      getAuthTokens()?.refreshToken !== token ||
      verifiedAccountId !== account.id
    )
      return;
    localStorage.setItem(key, JSON.stringify({ account, fingerprint }));
  } catch {
    // Offline access is optional when browser storage is unavailable.
  }
}

export async function readOfflineAccount(): Promise<AuthAccount | null> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    const fingerprint = await storedSessionFingerprint();
    if (
      !fingerprint ||
      value?.fingerprint !== fingerprint ||
      typeof value?.account?.id !== "string" ||
      typeof value?.account?.email !== "string"
    )
      return null;
    return value.account as AuthAccount;
  } catch {
    return null;
  }
}

export function forgetOfflineAccount(): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // The session can still be removed from memory.
  }
}

export function hasOfflineAccount(): boolean {
  try {
    return Boolean(localStorage.getItem(key));
  } catch {
    return false;
  }
}

export function subscribeOfflineAccountChange(
  listener: () => void,
): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
