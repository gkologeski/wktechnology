import { useEffect, useState } from "react";

// Presentation refresh only; deadlines remain the explicit timestamps saved on the request.
const CLOCK_REFRESH_MS = 60_000;
export function useTechnicalScopeClock(enabled: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setNow(Date.now());
    refresh();
    const timer = window.setInterval(refresh, CLOCK_REFRESH_MS);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [enabled]);
  return now;
}
