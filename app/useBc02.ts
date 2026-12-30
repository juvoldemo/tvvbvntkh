import { useEffect, useState } from "react";

type Upload = { revision: string; uploadedAt: string };

export function useBc02(signedIn: boolean) {
  const [upload, setUpload] = useState<Upload | null>(null);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (!signedIn) {
      setUpload(null);
      return;
    }
    let stopped = false;
    let pending = false;
    let previous = "";
    let failed = false;
    const started = performance.now();
    const retry = () => { failed = true; };
    const check = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const res = await fetch("/api/bc02-revision", { cache: "no-store", signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error("BC02 history unavailable");
        const next: Upload & { ageMs: number } = await res.json();
        if (stopped) return;
        // Let all instances expire their 15-second marker and coalesce paired month uploads.
        if (next.ageMs >= 0 && next.ageMs < 17_000) return;
        if (failed || (previous ? previous !== next.revision : next.ageMs <= performance.now() - started + 17_000)) {
          setGeneration(value => value + 1);
        }
        failed = false;
        if (previous !== next.revision) setUpload(next);
        previous = next.revision;
      } catch {
        failed = true;
      } finally {
        pending = false;
      }
    };
    void check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener("bc02-retry", retry);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener("bc02-retry", retry);
    };
  }, [signedIn]);
  return { upload, generation };
}
