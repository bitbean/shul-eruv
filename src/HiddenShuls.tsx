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
    {onMapSelect && !!items?.length && <span>Drag a shul pin to move it, or click its name to rename it.</span>}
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
  const moving = !adding && !!position;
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
    if (!adding || !map || !position) return;
    const pin = L.marker(position, {
      pane: "tooltipPane",
      icon: L.divIcon({ className: "shul-pin new-shul-pin", html: luchos, iconSize: [18, 18] }),
      draggable: !busy, title: "New shul", zIndexOffset: 1000,
    }).addTo(map);
    pin.on("dragend", () => setPosition(pinPosition(pin.getLatLng())));
    return () => { pin.remove(); };
  }, [adding, position, mapRef, busy]);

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

  function editPin(next: number, destination?: LatLngTuple) {
    if (!onMapSelect || !editor.current) return;
    onMapSelect();
    select(next);
    editor.current.open = true;
    editor.current.scrollIntoView({ block: "nearest" });
    if (destination) {
      setPosition(destination);
      setSaved(false);
      setError("");
    } else {
      input.current?.focus({ preventScroll: true });
      requestAnimationFrame(() => input.current?.select());
    }
  }

  useShulMarkers(mapRef, items, moving ? index : undefined, moving ? position : undefined,
    onMapSelect && !adding && !busy ? editPin : undefined);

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
        const result = await request<{ name: string; position?: LatLngTuple }>({
          action: moving ? "moveShul" : "renameShul",
          position: selected.position, previous: selected.name, name, to: position,
        });
        onSaved(items.map(item => item === selected ? { ...item, ...result } : item));
        setPosition(undefined);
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
    {onMapSelect && <button type="button" disabled={busy || moving} onClick={() => toggleAdd(!adding)}>
      {!adding && <Plus size={15}/>}{adding ? "Cancel new shul" : "Add shul"}
    </button>}
    <details hidden={!adding && !selected} ref={editor} className="shul-editor full-action" onToggle={event => {
      if (!event.currentTarget.open && adding && !busy) toggleAdd(false);
    }}>
      <summary>{adding ? "New shul" : moving ? "Unsaved shul move" : "Edit shul"}</summary>
      <form onSubmit={save}>
        {adding ? <span role="status">{position
          ? "Drag the green pin or click again to adjust its location."
          : "Click the map to place the new shul."}</span> : <label>Shul
          <select dir="auto" value={index} disabled={busy || moving} onChange={e => select(Number(e.target.value))}>
            {items.map((item, i) => <option key={item.position.join(",")} value={i}>{item.name}</option>)}
          </select>
        </label>}
        <label>Shul name
          <textarea ref={input} dir="auto" required rows={2} maxLength={120} value={name} disabled={busy}
            onChange={e => { setName(e.target.value); setSaved(false); setError(""); }} />
        </label>
        <small>{moving ? "Drag the green pin to adjust the location." : "Press Enter to choose where the second line starts."} Shul changes save separately from the public map.</small>
        <button disabled={busy || invalid || !name.trim() || (adding ? !position : !selected || (!moving && name.trim() === selected.name))}>
          {busy ? "Saving…" : adding || moving ? "Save shul" : "Save shul name"}
        </button>
        {moving && <button type="button" disabled={busy} onClick={() => { setPosition(undefined); setError(""); }}>Cancel move</button>}
        {saved && <span role="status">Shul saved.</span>}
        {(invalid || error) && <span role="alert">{invalid ? "Use one or two lines." : error}</span>}
      </form>
    </details>
  </>;
}

function useShulMarkers(mapRef: RefObject<L.Map>, items: Shul[], movingIndex: number | undefined,
  position: LatLngTuple | undefined, onSelect?: (index: number, destination?: LatLngTuple) => void) {
  const editable = !!onSelect;
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const icon = L.divIcon({
      className: "shul-pin",
      html: luchos,
      iconSize: [12, 12],
      iconAnchor: [6, 6],
    });
    const layer = L.layerGroup().addTo(map);
    const pins = items.map((shul, i) => i === movingIndex && position ? { ...shul, position } : shul);
    const northernmost = Math.max(...pins.map(shul => shul.position[0]));
    for (const [index, shul] of pins.entries()) {
      const interactive = editable && (movingIndex === undefined || index === movingIndex);
      const belowPin = shul.position[0] === northernmost;
      const name = document.createElement("span");
      name.dir = "auto";
      name.lang = "he";
      name.textContent = shul.name;
      const marker = L.marker(shul.position, {
        pane: "tooltipPane", // Keep pins above the boundary lines' invisible drag targets.
        icon, interactive, keyboard: interactive, draggable: interactive,
      })
        .bindTooltip(name, {
          className: shul.name.includes("\n") ? "shul-label manual-break" : "shul-label",
          direction: belowPin ? "bottom" : "top",
          offset: [0, belowPin ? 5 : -5],
          permanent: true,
          interactive,
        })
        .addTo(layer);
      if (index === movingIndex) marker.getElement()?.classList.add("moving-shul-pin");
      if (interactive) {
        marker.getElement()?.setAttribute("aria-label", "Edit shul: " + shul.name);
        marker.on("dragend", () => select.current?.(index, pinPosition(marker.getLatLng())));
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
  }, [items, mapRef, editable, movingIndex, position]);
}
