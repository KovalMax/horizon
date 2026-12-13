import { useEffect, useRef, useState } from "react";

type Progress = {
  event: boolean;
  list: boolean;
  places: string[];
  space: boolean;
};

const empty: Progress = { event: false, list: false, places: [], space: false };

function readProgress(key: string): Progress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved) return null;
    return {
      event: saved.event === true,
      list: saved.list === true,
      space: saved.space === true,
      places: Array.isArray(saved.places)
        ? Array.from(
            new Set<string>(
              saved.places.filter((id: unknown) => typeof id === "string"),
            ),
          ).slice(0, 2)
        : [],
    };
  } catch {
    return null;
  }
}

export function useSetupChecklist(accountId?: string) {
  const key = accountId ? `horizon.setup-checklist.v1.${accountId}` : "";
  const [progress, setProgress] = useState(() =>
    key ? readProgress(key) : null,
  );
  const latest = useRef(progress);

  useEffect(() => {
    if (!key) return;
    const refresh = (event: StorageEvent) => {
      if (event.key !== key) return;
      latest.current = readProgress(key);
      setProgress(latest.current);
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [key]);

  function update(change: (current: Progress) => Progress) {
    if (!key) return;
    const save = () => {
      const current = readProgress(key) ?? latest.current ?? empty;
      const next = change(current);
      latest.current = next;
      setProgress(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Keep progress usable in this session when storage is unavailable.
      }
    };
    if (navigator.locks) void navigator.locks.request(key, save).catch(save);
    else save();
  }

  return {
    progress,
    activate: () => update((current) => current),
    // The creation handler captures this render before submitting its request.
    record: (item: "event" | "list" | "space" | { placeId: string }) => {
      if (!progress) return;
      update((current) => {
        if (typeof item === "string")
          return current[item] ? current : { ...current, [item]: true };
        if (current.places.length >= 2 || current.places.includes(item.placeId))
          return current;
        return { ...current, places: [...current.places, item.placeId] };
      });
    },
  };
}
