import type { SpaceJoinRequest } from "./membersApi";

type JoinReceipt = Pick<SpaceJoinRequest, "id" | "status">;

function read(accountId: string, entry: "destination" | "join") {
  try {
    return sessionStorage.getItem(`horizon-welcome-${entry}.${accountId}`);
  } catch {
    return null;
  }
}

function write(
  accountId: string,
  entry: "destination" | "join",
  value?: string,
) {
  try {
    const key = `horizon-welcome-${entry}.${accountId}`;
    if (value === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // The current view can still finish setup without browser storage.
  }
}

export function readWelcomeDestination(accountId: string) {
  const path = read(accountId, "destination");
  return path &&
    (path === "/" || /^\/spaces\/[\w-]+\/(?:calendar|members)$/.test(path))
    ? path
    : null;
}

export function rememberWelcomeDestination(accountId: string, path: string) {
  write(accountId, "destination", path);
}

export function clearWelcomeRecovery(accountId: string) {
  write(accountId, "destination");
  write(accountId, "join");
}

export function readWelcomeJoinReceipt(accountId: string): JoinReceipt | null {
  try {
    const receipt = JSON.parse(read(accountId, "join") ?? "null");
    if (
      typeof receipt?.id === "string" &&
      ["pending", "approved", "declined"].includes(receipt.status)
    )
      return receipt;
  } catch {
    // Discard invalid storage.
  }
  return null;
}

export function rememberWelcomeJoinReceipt(
  accountId: string,
  { id, status }: JoinReceipt,
) {
  write(accountId, "join", JSON.stringify({ id, status }));
}
