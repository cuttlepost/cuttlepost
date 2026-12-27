import { useEffect, useRef } from "react";

/**
 * Call `refresh` every `intervalMs` while `active`, but only when the tab is
 * visible, plus once whenever the person comes back to it (typically from
 * their mail app, having just clicked a link).
 */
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
