import { useLayoutEffect, useRef } from "react";
import { Button } from "../../shared/ui";
import type { PlannerAppState } from "./usePlannerApp";

type ChecklistAction = "event" | "list" | "place" | "space";

export function getSetupCount(
  progress: PlannerAppState["setupChecklist"]["progress"],
) {
  if (!progress) return 0;
  return (
    Number(progress.event) +
    Number(progress.list) +
    Number(progress.places.length >= 2) +
    Number(progress.space)
  );
}

export function SetupChecklist({
  progress,
  hasPersonalSpace,
  onAction,
  onClose,
}: {
  progress: PlannerAppState["setupChecklist"]["progress"];
  hasPersonalSpace: boolean;
  onAction: (action: ChecklistAction) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openingForm = useRef(false);
  const done = getSetupCount(progress);
  const places = progress?.places.length ?? 0;

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    headingRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      requestAnimationFrame(() => {
        if (
          dialog.isConnected ||
          openingForm.current ||
          document.querySelector("dialog[open]")
        )
          return;
        const target =
          trigger instanceof HTMLElement &&
          trigger !== document.body &&
          trigger.isConnected
            ? trigger
            : document.querySelector<HTMLElement>(".main-content h1");
        target?.focus({ preventScroll: true });
      });
    };
  }, []);

  const items = [
    {
      action: "event",
      title: "Add an upcoming Calendar event",
      done: progress?.event,
      label: "Add event",
    },
    {
      action: "list",
      title: "Create a To-do list",
      done: progress?.list,
      label: "Create list",
    },
    {
      action: "place",
      title: "Save two places you visit often",
      done: places >= 2,
      label: "Save a place",
      detail: `${places} of 2 places saved`,
    },
    {
      action: "space",
      title: "Create a shared Space",
      done: progress?.space,
      label: "Create Space",
    },
  ] as const;

  return (
    <dialog
      className="setup-checklist"
      ref={dialogRef}
      aria-labelledby="setup-checklist-title"
      aria-describedby="setup-checklist-description"
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } =
          event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < left ||
          event.clientX > right ||
          event.clientY < top ||
          event.clientY > bottom
        )
          onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="setup-checklist-title" ref={headingRef} tabIndex={-1}>
        Your Horizon, ready to go
      </h2>
      <p id="setup-checklist-description">
        A few small steps to make it yours. Do them now or come back from
        Settings.
      </p>
      <p role="status">{done} of 4 done</p>
      <ul className="setup-checklist-items" role="list">
        {items.map((item) => (
          <li key={item.action}>
            <div>
              <strong>{item.title}</strong>
              {"detail" in item && <small>{item.detail}</small>}
            </div>
            {item.done ? (
              <span className="setup-checklist-done">Done</span>
            ) : (
              <Button
                variant="quiet"
                disabled={
                  !progress || (item.action !== "space" && !hasPersonalSpace)
                }
                onClick={() => {
                  openingForm.current = true;
                  onAction(item.action);
                }}
              >
                {item.label}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {progress && !hasPersonalSpace && done < 4 && (
        <p>Personal Space actions will be available when your Spaces load.</p>
      )}
      <div className="setup-checklist-footer">
        <Button variant={done === 4 ? "primary" : "quiet"} onClick={onClose}>
          {done === 4 ? "All set" : "I’ll do this later"}
        </Button>
      </div>
    </dialog>
  );
}
