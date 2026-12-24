import L from "leaflet";
import PathDrag from "leaflet-path-drag";
import type { Connector, ConnectorEnd, LatLngTuple } from "./mapData";

type Label = { marker: L.Marker; rotation: number };
type Labels = Map<string, Label>;

export function mapPoint(p: L.LatLng): LatLngTuple {
  return [Number(p.lat.toFixed(7)), Number(p.lng.toFixed(7))];
}

// Use the rendered box so wrapping, print typography and rotation all follow the label.
function boxFrame(map: L.Map, { marker, rotation }: Label) {
  const icon = marker.getElement()!;
  const box = icon.querySelector<HTMLElement>(".map-label-box")!;
  const origin = map.latLngToLayerPoint(marker.getLatLng()).add([
    parseFloat(icon.style.marginLeft), parseFloat(icon.style.marginTop),
  ]);
  const angle = rotation * Math.PI / 180;
  const horizontal = L.point(Math.cos(angle), Math.sin(angle));
  const vertical = L.point(-horizontal.y, horizontal.x);
  return { origin, horizontal, vertical, width: box.offsetWidth, height: box.offsetHeight };
}

function position(map: L.Map, labels: Labels, end: ConnectorEnd) {
  if (Array.isArray(end)) return L.latLng(end);
  const frame = boxFrame(map, labels.get(end.labelId)!);
  return map.layerPointToLatLng(frame.origin
    .add(frame.horizontal.multiplyBy(end.x * frame.width))
    .add(frame.vertical.multiplyBy(end.y * frame.height)));
}

function snapEnd(map: L.Map, labels: Labels, point: L.LatLng): ConnectorEnd {
  const pixel = map.latLngToLayerPoint(point);
  let nearest = Infinity;
  let result: ConnectorEnd = mapPoint(point);
  for (const [labelId, label] of labels) {
    const { origin, horizontal, vertical, width, height } = boxFrame(map, label);
    if (!width || !height) continue;
    const delta = pixel.subtract(origin);
    const x = delta.x * horizontal.x + delta.y * horizontal.y;
    const y = delta.x * vertical.x + delta.y * vertical.y;
    if (x < -6 || y < -6 || x > width + 6 || y > height + 6) continue;
    const u = Math.max(0, Math.min(1, x / width));
    const v = Math.max(0, Math.min(1, y / height));
    for (const [a, b] of [[0, v], [1, v], [u, 0], [u, 1]]) {
      const distance = Math.hypot(x - a * width, y - b * height);
      if (distance < nearest) {
        nearest = distance;
        result = { labelId, x: a, y: b };
      }
    }
  }
  return result;
}

type Editor = {
  renderer: L.Renderer;
  selectedId: string;
  select: (id: string) => void;
  update: (line: Connector) => void;
  lock: () => void;
  release: () => void;
};

export function addConnectors(map: L.Map, group: L.FeatureGroup, labels: Labels, lines: Connector[], editor?: Editor) {
  const cleanup: (() => void)[] = [];
  const redraw: (() => void)[] = [];
  const refresh = () => redraw.forEach(draw => draw());
  const observer = new ResizeObserver(refresh);

  for (const line of lines) {
    const points = () => line.ends.map(end => position(map, labels, end));
    const initial = points();
    const halo = L.polyline(initial, { color: "#fff", weight: 4, opacity: 0.85, interactive: false }).addTo(group);
    const stroke = L.polyline(initial, {
      className: "connector-line", color: "#263244", weight: 2, interactive: false,
    }).addTo(group);
    const handles: L.Marker[] = [];
    let hit: L.Polyline | undefined;
    const draw = (next: L.LatLng[], moveHandles = true) => {
      halo.setLatLngs(next);
      stroke.setLatLngs(next);
      if (moveHandles) handles.forEach((handle, index) => handle.setLatLng(next[index]));
    };
    redraw.push(() => {
      const next = points();
      draw(next);
      hit?.setLatLngs(next);
    });
    for (const end of line.ends) {
      if (Array.isArray(end)) continue;
      const { marker } = labels.get(end.labelId)!;
      observer.observe(marker.getElement()!);
      marker.on("drag", refresh);
    }
    if (!editor) continue;

    const target = L.polyline(initial, {
      renderer: editor.renderer, weight: 16, opacity: 0, className: "connector-target", bubblingMouseEvents: false,
    }).addTo(group);
    hit = target;
    const { dragging } = PathDrag.makeDraggable(target);
    dragging.enable();
    cleanup.push(() => dragging.disable());
    target.on("click", () => editor.select(line.id));
    target.on("dragstart", editor.lock);
    // PathDrag wraps the coordinates in an extra array during a drag.
    const draggedPoints = () => target.getLatLngs().flat(2) as L.LatLng[];
    target.on("drag", () => draw(draggedPoints()));
    target.on("dragend", () => {
      editor.release();
      // Moving the entire line frees both ends so it keeps its angle and length.
      const [a, b] = draggedPoints();
      editor.update({ ...line, ends: [mapPoint(a), mapPoint(b)] });
    });

    if (line.id !== editor.selectedId) continue;
    initial.forEach((point, index) => {
      const handle = L.marker(point, {
        pane: "editor-handles", draggable: true, zIndexOffset: 3000,
        title: "Drag to rotate or resize. Drop on a text box to attach.",
        icon: L.divIcon({ className: "connector-end", iconSize: [22, 22], iconAnchor: [11, 11] }),
      }).addTo(group);
      handles.push(handle);
      handle.on("dragstart", editor.lock);
      handle.on("drag", () => draw(handles.map(h => h.getLatLng()), false));
      handle.on("dragend", () => {
        editor.release();
        const ends: Connector["ends"] = [...line.ends];
        ends[index] = snapEnd(map, labels, handle.getLatLng());
        // Avoid collapsing both handles into an invisible, unselectable line.
        const [a, b] = ends.map(end => map.latLngToLayerPoint(position(map, labels, end)));
        if (a.equals(b)) {
          draw(points());
          return;
        }
        editor.update({ ...line, ends });
      });
    });
  }
  map.on("zoomend", refresh);
  return () => {
    map.off("zoomend", refresh);
    observer.disconnect();
    for (const { marker } of labels.values()) marker.off("drag", refresh);
    cleanup.forEach(dispose => dispose());
  };
}
