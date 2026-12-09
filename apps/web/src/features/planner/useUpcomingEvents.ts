import { useEffect, useState } from "react";
import type { EventItem } from "./domain";

export function useUpcomingEvents(events: EventItem[]) {
  const [, refresh] = useState(0);
  const now = Date.now();
  let nextEnd = Infinity;
  const upcoming = events.filter((event) => {
    if (event.allDay || !event.endsAt) return true;
    const end = Date.parse(event.endsAt);
    if (end <= now) return false;
    if (end < nextEnd) nextEnd = end;
    return true;
  });

  useEffect(() => {
    if (!Number.isFinite(nextEnd)) return;
    const update = () => refresh((count) => count + 1);
    const timer = window.setTimeout(
      update,
      Math.min(2_147_483_647, Math.max(0, nextEnd - Date.now())),
    );
    window.addEventListener("focus", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", update);
    };
  }, [nextEnd, now]);

  return upcoming;
}
