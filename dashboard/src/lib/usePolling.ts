import { useEffect, useRef } from "react";

/** Call `refresh` every `intervalMs` while `active` and the tab is visible, and once on returning to it. */
export function usePolling(active: boolean, refresh: () => void, intervalMs = 5000): void {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });

  useEffect(() => {
    if (!active) return;
    const tick = () => { if (document.visibilityState === "visible") latest.current(); };
    const timer = window.setInterval(tick, intervalMs);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active, intervalMs]);
}
