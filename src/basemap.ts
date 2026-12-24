import L from "leaflet";
import type { Road } from "./editorGeometry";

const osmCredit = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const cartoCredit = '&copy; <a href="https://carto.com/attributions">CARTO</a>';

type RoadLabel = { name: string; position: L.LatLngExpression; angle: number; offset?: number };

// Anchor these long roads on their eruv-facing stretches.
const citadelDrive: RoadLabel = { name: "Citadel Drive", position: [40.12158, -74.2521], angle: 5, offset: 10 };
const boundaryRoadNames: RoadLabel[] = [
  citadelDrive,
  { name: "South New Prospect Road", position: [40.1193993, -74.2534131], angle: 80, offset: 0 },
  { name: "County Line Road", position: [40.11483, -74.24829], angle: 31, offset: 12 },
];

function streetNameMarker({ name, position, angle, offset = 0 }: RoadLabel) {
  const text = document.createElement("span");
  text.textContent = name;
  text.style.transform = `translate(-50%, -50%) rotate(${angle}deg) translateY(${offset}px)`;
  return L.marker(position, {
    pane: "street-names", interactive: false, keyboard: false,
    icon: L.divIcon({ className: "local-street-name", html: text, iconSize: [0, 0] }),
  });
}

// Draw the bundled neighborhood streets when hosted tiles are unavailable.
function addLocalStreets(map: L.Map, roads: Road[]) {
  const boundaryNames = boundaryRoadNames.map(label => streetNameMarker(label).addTo(map));
  const streetLayer = L.layerGroup().addTo(map);
  const labels = L.layerGroup().addTo(map);
  const lines = roads.map(road => ({
    road,
    line: L.polyline(road.points, {
      pane: "tilePane", interactive: false, color: "#fff", weight: 4,
    }).addTo(streetLayer),
  }));

  function placeNames() {
    labels.clearLayers();
    const occupied: L.Bounds[] = [];
    const namedRoads = new Set<string>();
    const canvas = map.getContainer().getBoundingClientRect();
    for (const marker of boundaryNames) {
      const text = marker.getElement()?.firstElementChild;
      if (!text) continue;
      const rect = text.getBoundingClientRect();
      if (rect.left < canvas.left || rect.top < canvas.top || rect.right > canvas.right || rect.bottom > canvas.bottom) continue;
      namedRoads.add(text.textContent ?? "");
      occupied.push(L.bounds(
        map.containerPointToLayerPoint([rect.left - canvas.left, rect.top - canvas.top]),
        map.containerPointToLayerPoint([rect.right - canvas.left, rect.bottom - canvas.top]),
      ));
    }
    for (const { road, line } of lines) {
      if (namedRoads.has(road.name)) continue;
      const points = road.points.map(point => map.latLngToLayerPoint(point));
      const length = points.slice(1).reduce((sum, point, i) => sum + point.distanceTo(points[i]), 0);
      const width = road.name.length * 5.5;
      if (length < width) continue;

      const center = line.getCenter();
      const anchor = map.latLngToLayerPoint(center);
      let halfway = length / 2;
      let index = 1;
      for (; index < points.length - 1; index++) {
        const distance = points[index].distanceTo(points[index - 1]);
        if (halfway <= distance) break;
        halfway -= distance;
      }
      const delta = points[index].subtract(points[index - 1]);
      const angle = Math.atan2(delta.y, delta.x);
      const halfSize = L.point(Math.abs(Math.cos(angle)) * width / 2 + 5, Math.abs(Math.sin(angle)) * width / 2 + 5);
      const bounds = L.bounds(anchor.subtract(halfSize), anchor.add(halfSize));
      if (occupied.some(other => other.intersects(bounds))) continue;
      occupied.push(bounds);

      const degrees = angle * 180 / Math.PI;
      streetNameMarker({ name: road.name, position: center, angle: (degrees + 270) % 180 - 90 }).addTo(labels);
    }
  }

  placeNames();
  map.on("moveend", placeNames);
}

export function addBasemap(map: L.Map, roads: Road[], key?: string) {
  const pane = map.createPane("street-names");
  pane.style.zIndex = "450";
  pane.style.pointerEvents = "none";
  map.attributionControl.addAttribution(osmCredit);

  const tiles: L.TileLayer[] = [];
  function showTiles(layers: L.TileLayer[], fallback: () => void) {
    // Leaflet fires load after all requests settle, including failed requests.
    // Keep the detailed map if only individual tiles failed.
    function checkLayer(event: L.LeafletEvent) {
      const layer: L.TileLayer = event.target;
      if (layer.getContainer()?.querySelector(".leaflet-tile-loaded")) return;
      // Leaflet still uses the layer's map after firing load.
      queueMicrotask(() => {
        if (!map.hasLayer(layer)) return;
        for (const tile of layers) tile.off("load", checkLayer).remove();
        tiles.length = 0;
        fallback();
      });
    }
    tiles.push(...layers);
    for (const layer of layers) layer.on("load", checkLayer).addTo(map);
  }

  const showStreets = () => addLocalStreets(map, roads);
  function showFallback() {
    // A domain-restricted CARTO key can work in production but reject localhost.
    if (!import.meta.env.DEV) {
      showStreets();
      return;
    }
    const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, className: "osm-basemap",
    });
    showTiles([osm], showStreets);
  }

  if (key) {
    const tileUrl = (style: string) =>
      `https://basemaps.cartocdn.com/${style}/{z}/{x}/{y}.png?key=${encodeURIComponent(key)}`;
    const labels = L.tileLayer(tileUrl("light_only_labels"), { maxZoom: 19, crossOrigin: true, pane: "street-names" });
    // Below tile zoom 17, CARTO places the name west of the print area.
    const citadel = streetNameMarker(citadelDrive);
    function updateCitadel() {
      if (Math.round(map.getZoom()) < 17) citadel.addTo(map);
      else citadel.remove();
    }
    updateCitadel();
    map.on("zoomend", updateCitadel);
    labels.on("remove", () => {
      map.off("zoomend", updateCitadel);
      citadel.remove();
    });
    showTiles([
      L.tileLayer(tileUrl("light_nolabels"), { maxZoom: 19, crossOrigin: true, attribution: cartoCredit }),
      labels,
    ], showFallback);
  } else {
    showFallback();
  }
  return tiles;
}
