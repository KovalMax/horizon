import { HorizonMark } from "../../shared/ui";

export function SessionRestoreScreen() {
  return (
    <main className="session-restore">
      <div role="status">
        <HorizonMark large />
        <strong>Horizon</strong>
        <p>Restoring your Horizon session…</p>
      </div>
    </main>
  );
}
