import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import L from "leaflet";
import { Landmark, Plus } from "lucide-react";
import { request } from "./publishing";
import type { LatLngTuple } from "./mapData";

type Shul = { name: string; position: LatLngTuple };

const luchos = `<svg viewBox="0 0 10 10" aria-hidden="true" fill="currentColor" stroke="white">
  <path d="M.5 9.5V3a2.25 2.25 0 0 1 4.5 0v6.5Z M5 9.5V3a2.25 2.25 0 0 1 4.5 0v6.5Z"/>
  <path d="M1.75 3.5h2m-2 2h2m-2 2h2 M6.25 3.5h2m-2 2h2m-2 2h2" stroke-width=".75"/>
</svg>`;

// Remove passwords from legacy links without redeeming them.
const shulLink = new URLSearchParams(location.search).get("show-hidden-items") === "true";
if (shulLink && location.hash) {
  const hash = new URLSearchParams(location.hash.slice(1));
  hash.delete("password");
  history.replaceState(history.state, "", location.pathname + location.search + (hash.size ? "#" + hash : ""));
}

export function useShulControls(mapRef: RefObject<L.Map>, authorized: boolean, onMapSelect?: () => void) {
  const [show, setShow] = useState(authorized && shulLink);
  const [items, setItems] = useState<Shul[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!authorized || !show) return;
    let active = true;
    request<{ items: Shul[] }>({ action: "shuls" }).then(result => {
      if (active) setItems(result.items);
    }).catch(() => {
      if (!active) return;
      setShow(false);
      setError("Couldn’t load shul locations. Try again.");
    });
    return () => { active = false; };
  }, [authorized, show]);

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
    {items && <ShulEditor mapRef={mapRef} items={items} onMapSelect={onMapSelect} onSaved={setItems} />}
  </>;
}

function pinPosition({lat, lng}: L.LatLng): LatLngTuple {
  return [Number(lat.toFixed(7)), Number(lng.toFixed(7))];
}

function ShulEditor({ mapRef, items, onMapSelect, onSaved }: {
  mapRef: RefObject<L.Map>;
  items: Shul[];
  onMapSelect?: () => void;
  onSaved: (items: Shul[]) => void;
}) {
  const editor = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [index, setIndex] = useState(0);
  const [name, setName] = useState(items[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState(false);
  const [position, setPosition] = useState<LatLngTuple>();
  const selected = items[index];
  const invalid = name.trim().split("\n").length > 2;

  useEffect(() => {
    const map = mapRef.current;
    if (!adding || !map || busy) return;
    const container = map.getContainer();
    container.classList.add("placing-shul");
    const click = (event: L.LeafletMouseEvent) => setPosition(pinPosition(event.latlng));
    map.on("click", click);
    return () => {
      container.classList.remove("placing-shul");
      map.off("click", click);
    };
  }, [adding, mapRef, busy]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !position) return;
    const pin = L.marker(position, {
      icon: L.divIcon({ className: "shul-pin new-shul-pin", html: luchos, iconSize: [18, 18] }),
      draggable: !busy, title: "New shul", zIndexOffset: 1000,
    }).addTo(map);
    pin.on("dragend", () => setPosition(pinPosition(pin.getLatLng())));
    return () => { pin.remove(); };
  }, [position, mapRef, busy]);

  function toggleAdd(next: boolean) {
    setAdding(next);
    setPosition(undefined);
    setSaved(false);
    setError("");
    setName(next ? "" : selected?.name ?? "");
    if (next && editor.current) {
      onMapSelect?.();
      editor.current.open = true;
      input.current?.focus();
    }
  }

  function select(next: number) {
    if (next === index) return;
    setIndex(next);
    setName(items[next].name);
    setSaved(false);
    setError("");
  }

  useShulMarkers(mapRef, items, adding ? undefined : onMapSelect && (next => {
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
    if (busy || invalid || !name.trim() || (adding && !position)) return;
    setBusy(true);
    setError("");
    try {
      if (adding) {
        const { item } = await request<{ item: Shul }>({ action: "addShul", position, name });
        onSaved([...items, item]);
        setIndex(items.length);
        setName(item.name);
        setAdding(false);
        setPosition(undefined);
      } else {
        const result = await request<{ name: string }>({
          action: "renameShul", position: selected.position, previous: selected.name, name,
        });
        onSaved(items.map(item => item === selected ? { ...item, name: result.name } : item));
        setName(result.name);
      }
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save the shul.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {onMapSelect && <button type="button" disabled={busy} onClick={() => toggleAdd(!adding)}>
      {!adding && <Plus size={15}/>}{adding ? "Cancel new shul" : "Add shul"}
    </button>}
    <details hidden={!adding && !selected} ref={editor} className="shul-editor full-action" onToggle={event => {
      if (!event.currentTarget.open && adding && !busy) toggleAdd(false);
    }}>
      <summary>{adding ? "New shul" : "Edit shul"}</summary>
      <form onSubmit={save}>
        {adding ? <span role="status">{position
          ? "Drag the green pin or click again to adjust its location."
          : "Click the map to place the new shul."}</span> : <label>Shul
          <select dir="auto" value={index} disabled={busy} onChange={e => select(Number(e.target.value))}>
            {items.map((item, i) => <option key={item.position.join(",")} value={i}>{item.name}</option>)}
          </select>
        </label>}
        <label>Shul name
          <textarea ref={input} dir="auto" required rows={2} maxLength={120} value={name} disabled={busy}
            onChange={e => { setName(e.target.value); setSaved(false); setError(""); }} />
        </label>
        <small>Press Enter to choose where the second line starts. Changes save immediately for admins only.</small>
        <button disabled={busy || invalid || !name.trim() || (adding ? !position : !selected || name.trim() === selected.name)}>
          {busy ? "Saving…" : adding ? "Save shul" : "Save shul name"}
        </button>
        {saved && <span role="status">Shul saved.</span>}
        {(invalid || error) && <span role="alert">{invalid ? "Use one or two lines." : error}</span>}
      </form>
    </details>
  </>;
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
      html: luchos,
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
          offset: [0, belowPin ? 5 : -5],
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
