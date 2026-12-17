import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import L from "leaflet";
import { Landmark } from "lucide-react";
import { request } from "./publishing";
import type { LatLngTuple } from "./mapData";

type Shul = { name: string; position: LatLngTuple };
type Access =
  | { status: "loading" }
  | { status: "locked"; error?: string }
  | { status: "unlocked"; items: Shul[]; expiresAt: number };

async function requestAccess(password?: string, signal?: AbortSignal): Promise<Access> {
  try {
    const response = await fetch("/api/hidden-items", {
      cache: "no-store",
      signal,
      ...(password !== undefined && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      }),
    });

    if (response.ok) {
      const { items, expiresAt }: { items: Shul[]; expiresAt: number } = await response.json();
      return { status: "unlocked", items, expiresAt };
    }
    if (response.status === 401) {
      return { status: "locked", error: password !== undefined ? "Incorrect password." : undefined };
    }
  } catch {
    // A network error or an unavailable server leaves the layer locked.
  }
  return { status: "locked", error: "Shul access is unavailable. Try again later." };
}

export const shulLink = new URLSearchParams(location.search).get("show-hidden-items") === "true";

// Strip the password before waiting for the public map or Google sign-in.
// Share the one-time exchange across React remounts until the cookie is set.
function redeemLink() {
  if (!shulLink) return;
  const hash = new URLSearchParams(location.hash.slice(1));
  const password = hash.get("password");
  if (password === null) return;
  hash.delete("password");
  history.replaceState(history.state, "", location.pathname + location.search + (hash.size ? "#" + hash : ""));
  return requestAccess(password);
}

let linkAccess = redeemLink();

export default function HiddenShuls({ mapRef }: { mapRef: RefObject<L.Map> }) {
  const [access, setAccess] = useState<Access>({ status: "loading" });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void (linkAccess ?? requestAccess(undefined, controller.signal)).then((nextAccess) => {
      linkAccess = undefined;
      if (!controller.signal.aborted) setAccess(nextAccess);
    });
    return () => controller.abort();
  }, []);

  useShulMarkers(mapRef, access.status === "unlocked" ? access.items : undefined);

  useEffect(() => {
    if (access.status !== "unlocked") return;
    const timeout = window.setTimeout(() => setAccess({ status: "locked" }), access.expiresAt - Date.now());
    return () => window.clearTimeout(timeout);
  }, [access]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = new FormData(form).get("password");
    if (typeof password !== "string" || submitting) return;
    setSubmitting(true);
    const nextAccess = await requestAccess(password);
    form.reset();
    setAccess(nextAccess);
    setSubmitting(false);
  }

  if (access.status === "unlocked") return null;

  return (
    <section className="layer-card shul-access" aria-label="Shul locations">
      {access.status === "loading" ? (
        <p role="status">Checking shul access…</p>
      ) : (
        <form method="post" onSubmit={unlock}>
          <label htmlFor="shul-password">Password for shul locations</label>
          <input id="shul-password" name="password" type="password" autoComplete="current-password" maxLength={128} required />
          <button type="submit" disabled={submitting}>{submitting ? "Unlocking…" : "Show shuls"}</button>
          {access.error && <p role="alert">{access.error}</p>}
        </form>
      )}
    </section>
  );
}

export function useShulControls(mapRef: RefObject<L.Map>, authorized: boolean, onMapSelect?: () => void) {
  const [show, setShow] = useState(authorized && shulLink);
  const [items, setItems] = useState<Shul[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!show) return;
    let active = true;
    request<{ items: Shul[] }>({ action: "shuls" }).then(result => {
      if (active) setItems(result.items);
    }).catch(() => {
      if (!active) return;
      setShow(false);
      setError("Couldn’t load shul locations. Try again.");
    });
    return () => { active = false; };
  }, [show]);

  if (!authorized) return null;
  return <>
    <button type="button" className="full-action" aria-pressed={show} onClick={() => {
      setError("");
      setItems(undefined);
      setShow(!show);
    }}>
      <Landmark size={17} aria-hidden="true" />
      {show ? (items ? "Hide shuls" : "Loading shuls…") : "Show shuls"}
    </button>
    {error && <span className="full-action" role="alert">{error}</span>}
    {onMapSelect && !!items?.length && <span>Click a shul name or pin on the map to rename it.</span>}
    {items && items.length > 0 && <ShulEditor mapRef={mapRef} items={items} onMapSelect={onMapSelect} onSaved={(selected, name) => {
      setItems(current => current?.map(item => item === selected ? { ...item, name } : item));
    }} />}
  </>;
}

function ShulEditor({ mapRef, items, onMapSelect, onSaved }: {
  mapRef: RefObject<L.Map>;
  items: Shul[];
  onMapSelect?: () => void;
  onSaved: (selected: Shul, name: string) => void;
}) {
  const editor = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [index, setIndex] = useState(0);
  const [name, setName] = useState(items[0].name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const selected = items[index];
  const invalid = name.trim().split("\n").length > 2;

  function select(next: number) {
    if (next === index) return;
    setIndex(next);
    setName(items[next].name);
    setSaved(false);
    setError("");
  }

  useShulMarkers(mapRef, items, onMapSelect && (next => {
    if (busy || !editor.current) return;
    onMapSelect();
    select(next);
    editor.current.open = true;
    editor.current.scrollIntoView({ block: "nearest" });
    input.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => input.current?.select());
  }));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ name: string }>({
        action: "renameShul", position: selected.position, previous: selected.name, name,
      });
      onSaved(selected, result.name);
      setName(result.name);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save the shul name.");
    } finally {
      setBusy(false);
    }
  }

  return <details ref={editor} className="shul-editor full-action">
    <summary>Edit shul</summary>
    <form onSubmit={save}>
      <label>Shul
        <select dir="auto" value={index} disabled={busy} onChange={e => select(Number(e.target.value))}>
          {items.map((item, i) => <option key={item.position.join(",")} value={i}>{item.name}</option>)}
        </select>
      </label>
      <label>Shul name
        <textarea ref={input} dir="auto" required rows={2} maxLength={120} value={name} disabled={busy}
          onChange={e => { setName(e.target.value); setSaved(false); setError(""); }} />
      </label>
      <small>Press Enter to choose where the second line starts. Changes apply to the private map only.</small>
      <button disabled={busy || invalid || !name.trim() || name.trim() === selected.name}>
        {busy ? "Saving…" : "Save shul name"}
      </button>
      {saved && <span role="status">Shul name saved.</span>}
      {(invalid || error) && <span role="alert">{invalid ? "Use one or two lines." : error}</span>}
    </form>
  </details>;
}

function useShulMarkers(mapRef: RefObject<L.Map>, items?: Shul[], onSelect?: (index: number) => void) {
  const interactive = !!onSelect;
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    const map = mapRef.current;
    if (!items || !map) return;

    const icon = L.divIcon({
      className: "shul-pin",
      iconSize: [12, 12],
      iconAnchor: [6, 6],
    });
    const layer = L.layerGroup().addTo(map);
    const northernmost = Math.max(...items.map(shul => shul.position[0]));
    for (const [index, shul] of items.entries()) {
      const belowPin = shul.position[0] === northernmost;
      const name = document.createElement("span");
      name.dir = "auto";
      name.lang = "he";
      name.textContent = shul.name;
      const marker = L.marker(shul.position, { icon, interactive, keyboard: interactive })
        .bindTooltip(name, {
          className: shul.name.includes("\n") ? "shul-label manual-break" : "shul-label",
          direction: belowPin ? "bottom" : "top",
          offset: [0, belowPin ? 6 : -6],
          permanent: true,
          interactive,
        })
        .addTo(layer);
      if (interactive) {
        marker.getElement()?.setAttribute("aria-label", "Edit shul name: " + shul.name);
        // Leaflet forwards interactive tooltip clicks to the bound marker.
        marker.on("click", () => select.current?.(index));
        marker.on("keydown", ({ originalEvent }) => {
          if (originalEvent.key === "Enter" || originalEvent.key === " ") {
            originalEvent.preventDefault();
            select.current?.(index);
          }
        });
      }
    }

    return () => { layer.remove(); };
  }, [items, mapRef, interactive]);
}
