import { useState, type FormEvent } from "react";
import { Button, HorizonMark, SpaceGlyph } from "../../shared/ui";
import type { PlannerAppState } from "./usePlannerApp";
import {
  clearWelcomeRecovery,
  readWelcomeDestination,
  readWelcomeJoinReceipt,
  rememberWelcomeDestination,
  rememberWelcomeJoinReceipt,
} from "./welcomeRecovery";

function joinLinkId(value: string): string | null {
  const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  if (uuid.test(value)) return value;
  try {
    const id = new URL(value, window.location.origin).searchParams.get("join");
    return id && uuid.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function FirstSignupWelcome({
  state,
  account,
  finishWelcome,
  signOut,
}: {
  state: PlannerAppState;
  account: { id: string; email: string };
  finishWelcome: () => Promise<void>;
  signOut: () => Promise<boolean>;
}) {
  const [destination, setDestination] = useState(() =>
    readWelcomeDestination(account.id),
  );
  const [choice, setChoice] = useState<"create" | "join" | null>(null);
  const [joinReceipt, setJoinReceipt] = useState(() =>
    readWelcomeJoinReceipt(account.id),
  );
  const joinResult =
    state.myJoinRequests.find((request) => request.id === joinReceipt?.id)
      ?.status ?? joinReceipt?.status;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const personal = state.activeSpaces.find(
    (space) => space.tone === "personal",
  );
  const loading =
    state.spacesStatus === "loading" || state.spacesStatus === "idle";
  const soloPath = personal ? `/spaces/${personal.id}/calendar` : "";

  const finish = async (path: string) => {
    setDestination(path);
    rememberWelcomeDestination(account.id, path);
    try {
      await finishWelcome();
      if (window.location.pathname + window.location.search !== path)
        state.go(path);
      clearWelcomeRecovery(account.id);
    } catch {
      setError(
        "We couldn’t finish setup. Check your connection and try again.",
      );
    }
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(
      new FormData(event.currentTarget).get("choice") ?? "",
    ).trim();
    void run(async () => {
      if (choice === "create") {
        const space = await state.addSharedSpace(value);
        if (space) await finish(`/spaces/${space.id}/members`);
      } else {
        const id = joinLinkId(value);
        if (!id) {
          setError("Enter the join link or code shared by the Space Owner.");
          return;
        }
        const request = await state.requestJoinAccess(id);
        if (!request) {
          setError(
            "We couldn’t request access. Check your connection and ask the Space Owner if the link is still active.",
          );
        } else if (request.status === "declined") {
          setError(
            "This request was declined. Contact the Space Owner if you still need access.",
          );
        } else {
          setJoinReceipt({ id: request.id, status: request.status });
          rememberWelcomeJoinReceipt(account.id, request);
        }
      }
    });
  };

  return (
    <main className="welcome-card auth-card first-signup-card">
      <HorizonMark large />
      <p>Signed in as {account.email}.</p>
      {loading && !personal && <h1 role="status">Loading your Spaces…</h1>}
      {state.spacesStatus === "error" && !personal && (
        <>
          <h1>We couldn’t load your personal Space</h1>
          <p role="alert">
            {state.spacesError || "Try loading your Spaces again."}
          </p>
          <Button onClick={state.retrySpaces}>Retry</Button>
        </>
      )}
      {state.spacesStatus === "ready" && !personal && (
        <>
          <h1>No personal Space found</h1>
          <p role="alert">
            Your Spaces loaded, but this account doesn’t have a personal Space.
          </p>
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={busy}
            onClick={() => void run(() => finish(destination ?? "/"))}
          >
            Continue to Horizon
          </Button>
        </>
      )}
      {personal && (
        <>
          <h1>Your personal Space is ready</h1>
          <div className="first-signup-space">
            <SpaceGlyph space={personal} />
            <div>
              <strong>{personal.name}</strong>
              {personal.members === 1 && <small>Only you can see it.</small>}
            </div>
          </div>
          {error && <p role="alert">{error}</p>}
          {destination ? (
            <Button
              disabled={busy}
              onClick={() => void run(() => finish(destination))}
            >
              {busy ? "Finishing setup…" : "Continue to Horizon"}
            </Button>
          ) : joinResult ? (
            <>
              <p role="status">
                {joinResult === "approved"
                  ? "Your request was approved. You now have access."
                  : joinResult === "declined"
                    ? "The Space Owner declined your request."
                    : "Your request was sent. The Space Owner needs to approve it."}
              </p>
              <Button
                disabled={busy}
                onClick={() => void run(() => finish(soloPath))}
              >
                Continue to my Space
              </Button>
            </>
          ) : choice ? (
            <form key={choice} onSubmit={submit}>
              <label className="form-field">
                {choice === "create" ? "Space name" : "Join link or code"}
                <input
                  name="choice"
                  required
                  autoFocus
                  maxLength={choice === "create" ? 80 : undefined}
                  disabled={busy}
                />
              </label>
              {choice === "create" && state.spacesError && (
                <p role="alert">{state.spacesError}</p>
              )}
              <Button type="submit" disabled={busy}>
                {choice === "create" ? "Create Space" : "Request to join"}
              </Button>
              <Button
                variant="quiet"
                disabled={busy}
                onClick={() => {
                  setChoice(null);
                  setError("");
                }}
              >
                Back
              </Button>
            </form>
          ) : (
            <>
              <strong>Planning with others?</strong>
              {state.myInvitations.length > 0 && (
                <Button
                  variant="outline"
                  onClick={() => void run(() => finish("/"))}
                >
                  Review Space invitations
                </Button>
              )}
              <Button variant="outline" onClick={() => setChoice("create")}>
                Create a shared Space
              </Button>
              <Button variant="outline" onClick={() => setChoice("join")}>
                Join a Space
              </Button>
              <Button
                disabled={busy}
                onClick={() => void run(() => finish(soloPath))}
              >
                Continue solo for now
              </Button>
            </>
          )}
        </>
      )}
      <Button variant="quiet" disabled={busy} onClick={() => void signOut()}>
        Sign out
      </Button>
    </main>
  );
}
