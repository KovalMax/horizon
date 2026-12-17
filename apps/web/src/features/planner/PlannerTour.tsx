import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, HorizonMark } from "../../shared/ui";

const steps = [
  {
    anchor: "spaces",
    title: "Spaces keep plans together",
    body: "A Space keeps its Calendar, To-dos, and Saved places together. Use your personal Space or plan with other Members in a shared Space.",
  },
  {
    anchor: "calendar",
    title: "Pick a day, see its plans",
    body: "Choose a day to see its Calendar events, or use the date picker to jump ahead.",
  },
  {
    anchor: "tasks",
    title: "To-dos and shopping lists",
    body: "Create To-do lists for errands, groceries, or chores. Members with editing access can add and complete Tasks.",
  },
  {
    anchor: "places",
    title: "Save the places you visit often",
    body: "Save a place with its address and a category so you and the other Members of this Space can find it again.",
  },
  {
    anchor: "notifications",
    title: "Stay in the loop",
    body: "Notifications show updates and reminders. Choose how Horizon reaches you in Settings, where you can also replay this tour.",
  },
] as const;

export function PlannerTour({
  path,
  personalSpaceId,
  navigate,
  saveCompletion,
  onClose,
  onFinish,
}: {
  path: string;
  personalSpaceId?: string;
  navigate: (path: string) => void;
  saveCompletion?: () => Promise<void>;
  onClose: () => void;
  onFinish: () => void;
}) {
  const [index, setIndex] = useState(-1);
  const [expectedPath, setExpectedPath] = useState(path);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const step = steps[index];
  const last = index === steps.length - 1;
  const [spotlight, setSpotlight] = useState<{
    step: typeof step;
    bounds: DOMRect;
    position?: { top: number; left: number };
  }>();
  const activeSpotlight =
    spotlight?.step === step && path === expectedPath ? spotlight : undefined;

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const previousFocus = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      requestAnimationFrame(() => {
        if (dialog.isConnected || document.querySelector("dialog[open]"))
          return;
        const target =
          previousFocus instanceof HTMLElement &&
          previousFocus !== document.body &&
          previousFocus.isConnected
            ? previousFocus
            : document.querySelector<HTMLElement>(".main-content h1");
        target?.focus({ preventScroll: true });
      });
    };
  }, []);

  useLayoutEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [index]);

  useEffect(() => {
    if (path !== expectedPath) onClose();
  }, [path, expectedPath, onClose]);

  useEffect(() => {
    window.addEventListener("popstate", onClose);
    return () => window.removeEventListener("popstate", onClose);
  }, [onClose]);

  useLayoutEffect(() => {
    if (!step || last || path !== expectedPath) return;
    const main = document.querySelector(".main-content");
    const card = cardRef.current;
    if (!main || !card) return;
    let frame = 0;
    let target: HTMLElement | null = null;
    const measure = () => {
      const candidate = main.querySelector<HTMLElement>(
        `[data-tour="${step.anchor}"]`,
      );
      if (candidate !== target) {
        if (target) resize.unobserve(target);
        target = candidate;
        if (target) {
          target.scrollIntoView({ block: "nearest", behavior: "instant" });
          resize.observe(target);
        }
      }
      const bounds = target?.getBoundingClientRect();
      if (
        !bounds?.width ||
        !bounds.height ||
        bounds.top < 0 ||
        bounds.bottom > window.innerHeight
      ) {
        setSpotlight(undefined);
        return;
      }
      const { offsetWidth: width, offsetHeight: height } = card;
      const mobile = window.matchMedia("(max-width: 1023px)").matches;
      const edge = 16;
      const gap = 16;
      const bottom = window.innerHeight - (mobile ? 88 : edge);
      const left = Math.min(
        Math.max(edge, bounds.left),
        window.innerWidth - width - edge,
      );
      const sideTop = Math.min(Math.max(edge, bounds.top), bottom - height);
      let position: { top: number; left: number } | undefined;
      if (!mobile && bounds.right + gap + width + edge <= window.innerWidth) {
        position = { top: sideTop, left: bounds.right + gap };
      } else if (!mobile && bounds.left - gap - width >= edge) {
        position = { top: sideTop, left: bounds.left - gap - width };
      } else if (bounds.bottom + gap + height <= bottom) {
        position = { top: bounds.bottom + gap, left };
      } else if (bounds.top - gap - height >= edge) {
        position = { top: bounds.top - gap - height, left };
      }
      setSpotlight(position ? { step, bounds, position } : undefined);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(main);
    resize.observe(card);
    const mutations = new MutationObserver(schedule);
    mutations.observe(main, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [step, last, path, expectedPath]);

  const goTo = (nextIndex: number) => {
    const next = steps[nextIndex];
    const nextPath =
      next.anchor === "spaces"
        ? "/"
        : next.anchor === "notifications"
          ? "/notifications"
          : personalSpaceId
            ? `/spaces/${personalSpaceId}/${next.anchor}`
            : path;
    setSpotlight(undefined);
    setExpectedPath(nextPath);
    setIndex(nextIndex);
    if (nextPath !== path) navigate(nextPath);
  };

  const finish = async (completed = false) => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await saveCompletion?.();
      if (completed) onFinish();
      else onClose();
    } catch {
      setError("We couldn’t save your tour progress. Try again.");
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={`planner-tour${activeSpotlight ? " has-spotlight" : ""}`}
      aria-labelledby="planner-tour-title"
      aria-describedby="planner-tour-description"
      onClick={(event) => {
        if (event.target === event.currentTarget) void finish();
      }}
      onCancel={(event) => {
        event.preventDefault();
        void finish();
      }}
    >
      {activeSpotlight && (
        <div
          className="planner-tour-spotlight"
          data-tour-highlight={step?.anchor}
          aria-hidden="true"
          style={{
            left: activeSpotlight.bounds.left - 4,
            top: activeSpotlight.bounds.top - 4,
            width: activeSpotlight.bounds.width + 8,
            height: activeSpotlight.bounds.height + 8,
          }}
        />
      )}
      <div
        ref={cardRef}
        className="planner-tour-card"
        style={activeSpotlight?.position}
      >
        {step ? (
          <>
            <div className="planner-tour-top">
              <span aria-live="polite">
                Step {index + 1} of {steps.length}
              </span>
              <Button
                variant="quiet"
                disabled={saving}
                onClick={() => void finish()}
              >
                Skip tour
              </Button>
            </div>
            <div className="planner-tour-progress" aria-hidden="true">
              {steps.map(({ anchor }, position) => (
                <span
                  key={anchor}
                  className={position <= index ? "is-filled" : ""}
                />
              ))}
            </div>
          </>
        ) : (
          <HorizonMark />
        )}
        <h2 id="planner-tour-title" ref={titleRef} tabIndex={-1}>
          {step?.title ?? "Welcome to Horizon"}
        </h2>
        <p id="planner-tour-description">
          {step?.body ??
            "Horizon brings plans, lists, and places together. Want a quick look around? It takes about a minute."}
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="planner-tour-actions">
          {step ? (
            <Button
              variant="quiet"
              disabled={index === 0 || saving}
              onClick={() => goTo(index - 1)}
            >
              Back
            </Button>
          ) : (
            <Button
              variant="quiet"
              disabled={saving}
              onClick={() => void finish()}
            >
              Skip for now
            </Button>
          )}
          <Button
            disabled={saving}
            onClick={() => (last ? void finish(true) : goTo(index + 1))}
          >
            {saving
              ? "Saving…"
              : step
                ? last
                  ? "Finish"
                  : "Next"
                : "Show me around"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
