import { useEffect, useState } from "react";
import { request, type Publication, type PublishedMap } from "./publishing";

type Draft = { base: number; json: string; time: string; key: string };

export function useDraft(initial: PublishedMap, email: string | undefined, json: string) {
  const prefix = "eruv:draft:" + email + ":";
  const [key] = useState(() => email ? prefix + crypto.randomUUID() : "");
  const [{version, dates}, setPublication] = useState<Publication>(initial);
  const [saved, setSaved] = useState(json);
  const [base, setBase] = useState(version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    if (!email) return [];
    try {
      return Object.keys(localStorage).filter(k => k.startsWith(prefix)).flatMap(k => {
        try {
          const item = JSON.parse(localStorage.getItem(k)!);
          return typeof item?.json === "string" && typeof item.time === "string" && Number.isInteger(item.base)
            ? [{...item, key:k}] : [];
        } catch { return []; }
      }).sort((a,b) => b.time.localeCompare(a.time));
    } catch { return []; }
  });
  const dirty = saved !== json;
  useEffect(() => {
    if (!email) return;
    try {
      if (dirty) localStorage.setItem(key, JSON.stringify({base, json, time:new Date().toISOString()}));
      else localStorage.removeItem(key);
      setWarning("");
    } catch { setWarning("Draft storage is unavailable. Export JSON for a backup."); }
    if (!dirty) return;
    const guard = (e:BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [email, key, json, base, dirty]);

  function remove(d: Draft) {
    try {
      const item = JSON.parse(localStorage.getItem(d.key) || "null");
      if (item?.time === d.time) localStorage.removeItem(d.key);
      setDrafts(list => list.filter(other => other.key !== d.key));
    } catch { setWarning("Unable to remove this draft."); }
  }
  async function publish() {
    if (busy || !email || !dirty) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<Publication>({ action:"publish", base, json });
      setPublication(result);
      setBase(result.version);
      setSaved(json);
    } catch(e) {
      setError(e instanceof Error ? e.message : "Save failed. Your draft is still open.");
    } finally { setBusy(false); }
  }
  return { drafts, remove, dirty, busy, publish, error, warning, version, dates, setBase, stale:base !== version };
}
