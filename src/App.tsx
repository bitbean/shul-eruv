import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import L from "leaflet";
import PathDrag from "leaflet-path-drag";
import "leaflet/dist/leaflet.css";
import {
  AlertTriangle,
  Braces,
  Check,
  ChevronDown,
  Copy,
  Download,
  Upload,
  Pencil,
  Undo2,
  Redo2,
  Magnet,
  Minus,
  Square,
  Crosshair,
  MapPinned,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Route,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  type BoundaryKind,
  type BoundarySegment,
  type Connector,
  type LatLngTuple,
  type MapLabel,
  type MapShape,
  type EruvConfig,
} from "./mapData";
import roadData from "./roads.json";
import { addBasemap } from "./basemap";
import { followRoad, moveJoinedPoint, moveLine, nearestRoadPoint, replaceLine, type Road } from "./editorGeometry";
import { parseConfig } from "./configImport";
import { lockMapInteractions } from "./mapDragLock";
import { addLabelResizeHandles } from "./labelResize";
import { addConnectors, mapPoint } from "./connectors";
import { local, type PublishedMap, type Access } from "./publishing";
import { JsonEditor } from "./JsonEditor";
import { Management } from "./Management";
import { useDraft } from "./useDraft";
import { useShulControls } from "./HiddenShuls";

const roads = roadData.roads as Road[];
const defaultMarkerOffset: [number, number] = [0, -16];
const markerSteps = new Map<string, [number, number]>([
  ["ArrowLeft", [-1, 0]], ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]], ["ArrowDown", [0, 1]],
]);
type EditSnapshot = { config: EruvConfig; segments: BoundarySegment[]; labels: MapLabel[]; shapes: MapShape[]; zoom: number };

const cartoBasemapKey = import.meta.env.VITE_CARTO_BASEMAP_KEY?.trim();
const PRINT_PREP_CLASS = "print-prep";
const PRINT_BORDERS_KEY = "shul-eruv:printTextBoxBorders";
const sourceCodeUrl = import.meta.env.VITE_SOURCE_CODE_URL || __SOURCE_CODE_URL__;
const mapLabelTypographyDefaults: Record<
  MapLabel["variant"],
  { fontSizePt: number; fontWeight: number }
> = {
  callout: { fontSizePt: 7.4, fontWeight: 850 },
  handwritten: { fontSizePt: 12, fontWeight: 900 },
  plain: { fontSizePt: 9.4, fontWeight: 800 },
};

function roundCoordinate(value: number) {
  return Number(value.toFixed(7));
}

function roundFontSize(value: number) {
  return Number(value.toFixed(1));
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function getPointBetween(first: LatLngTuple, second: LatLngTuple): LatLngTuple {
  return [
    roundCoordinate((first[0] + second[0]) / 2),
    roundCoordinate((first[1] + second[1]) / 2),
  ];
}

function getMapLabelTypography(label: MapLabel) {
  const defaults = mapLabelTypographyDefaults[label.variant];

  return {
    fontSizePt: label.fontSizePt ?? defaults.fontSizePt,
    fontWeight: label.fontWeight ?? defaults.fontWeight,
  };
}

function getLabelWidth(label: MapLabel) {
  return label.widthPx ?? (label.variant === "callout" ? 176 : label.variant === "handwritten" ? 84 : 92);
}

function getMapLabelBoxStyle(label: MapLabel) {
  const styleParts: string[] = [];
  if (label.color && /^#[0-9a-f]{6}$/i.test(label.color)) {
    styleParts.push(`color: ${label.color}`);
  }
  if (typeof label.rotationDeg === "number") {
    styleParts.push(`transform: rotate(${label.rotationDeg}deg)`, "transform-origin: top left");
  }

  if (typeof label.fontSizePt === "number") {
    styleParts.push(`font-size: ${roundFontSize(label.fontSizePt)}pt`);
  }

  if (typeof label.fontWeight === "number") {
    styleParts.push(`font-weight: ${Math.round(label.fontWeight)}`);
  }

  return styleParts.length > 0 ? ` style="${styleParts.join("; ")}"` : "";
}

async function writeClipboardText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {
    const textArea = document.createElement("textarea");
    textArea.value = value;
    textArea.setAttribute("readonly", "");
    textArea.style.position = "fixed";
    textArea.style.left = "-9999px";
    textArea.style.top = "0";
    document.body.appendChild(textArea);
    textArea.select();

    const copied = document.execCommand("copy");
    document.body.removeChild(textArea);

    if (!copied) {
      throw new Error("Unable to copy JSON");
    }
  }
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function App({ initial, access, account }: {
  initial: PublishedMap; access?: Access; account: React.ReactNode;
}) {
  const {boundarySegments, mapLabels, mapShapes} = initial.config;
  const [loadedConfig, setLoadedConfig] = useState(initial.config);
  const canEdit = local || !!access;
  const config = loadedConfig;
  const { boundaryStyles, boundaryMarkers, connectors } = config;
  const [selectedConnectorId, setSelectedConnectorId] = useState("");
  const selectedConnector = connectors?.find(line => line.id === selectedConnectorId);
  const printPreviewDefaults = config.map.printPreview;
  const [advanced, setAdvanced] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const sheetRef = useRef<HTMLElement>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [isMapLocked, setIsMapLocked] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [selectedRoadId, setSelectedRoadId] = useState("");
  const [editorStatus, setEditorStatus] = useState("");
  const [editableMapShapes, setEditableMapShapes] = useState(() => structuredClone(mapShapes));
  const [selectedShapeId, setSelectedShapeId] = useState("");
  const [jsonEditor, setJsonEditor] = useState<"notes" | "vaadMembers" | "all" | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<EditSnapshot[]>([]);
  const historyIndex = useRef(-1);
  const restoringHistory = useRef(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const mapNodeRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.FeatureGroup | null>(null);
  const tileLayersRef = useRef<L.TileLayer[]>([]);
  const [showBoundary, setShowBoundary] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [selectedMarkerId, setSelectedMarkerId] = useState("");
  const markerControlsRef = useRef<HTMLElement>(null);
  const selectedMarker = boundaryMarkers.find(marker => marker.id === selectedMarkerId);
  const [isPrintPreview, setIsPrintPreview] = useState(false);
  const [printBorders, setPrintBorders] = useState(() => {
    try { return localStorage.getItem(PRINT_BORDERS_KEY) === "true"; }
    catch { return false; }
  });
  const [isPrintEditing, setIsPrintEditing] = useState(false);
  const isEditing = isPrintPreview ? isPrintEditing : isEditMode;
  const [editableBoundarySegments, setEditableBoundarySegments] = useState(
    () => structuredClone(boundarySegments),
  );
  const [selectedBoundarySegmentId, setSelectedBoundarySegmentId] = useState(
    () => boundarySegments[0]?.id ?? "",
  );
  const [selectedBoundaryPointIndex, setSelectedBoundaryPointIndex] =
    useState(0);
  const [clickedBoundaryPoint, setClickedBoundaryPoint] =
    useState<{ segment: BoundarySegment; index: number } | null>(null);
  const [editableMapLabels, setEditableMapLabels] = useState(() => structuredClone(mapLabels));
  const [selectedMapLabelId, setSelectedMapLabelId] = useState(
    () => mapLabels[0]?.id ?? "",
  );
  const [printZoomPercent, setPrintZoomPercent] = useState(
    printPreviewDefaults.defaultZoomPercent,
  );
  const [jsonCopyStatus, setJsonCopyStatus] = useState("Copy JSON");
  const [jsonOutput, setJsonOutput] = useState("");
  const mapBounds = useMemo(
    () => L.latLngBounds((editableBoundarySegments.length ? editableBoundarySegments : boundarySegments).flatMap(s => s.points)),
    [editableBoundarySegments],
  );
  const boundsRef = useRef(mapBounds);
  boundsRef.current = mapBounds;
  const selectedRoad = roads.find(road => road.id === selectedRoadId);
  const selectedShape = editableMapShapes.find(shape => shape.id === selectedShapeId);

  useEffect(() => {
    if (restoringHistory.current) { restoringHistory.current = false; return; }
    const snapshot = { config, segments: editableBoundarySegments, labels: editableMapLabels, shapes: editableMapShapes, zoom: printZoomPercent };
    if (JSON.stringify(historyRef.current[historyIndex.current]) === JSON.stringify(snapshot)) return;
    historyRef.current = [...historyRef.current.slice(0, historyIndex.current + 1), structuredClone(snapshot)].slice(-60);
    historyIndex.current = historyRef.current.length - 1;
    setHistoryVersion(v => v + 1);
  }, [config, editableBoundarySegments, editableMapLabels, editableMapShapes, printZoomPercent]);
  const selectedMapLabel = useMemo(
    () =>
      editableMapLabels.find((label) => label.id === selectedMapLabelId) ??
      editableMapLabels[0] ??
      null,
    [editableMapLabels, selectedMapLabelId],
  );
  const selectedMapLabelTypography = selectedMapLabel
    ? getMapLabelTypography(selectedMapLabel)
    : null;
  const labelWidth = selectedMapLabel ? getLabelWidth(selectedMapLabel) : 0;
  const selectedBoundarySegment = useMemo(
    () =>
      editableBoundarySegments.find(
        (segment) => segment.id === selectedBoundarySegmentId,
      ) ??
      editableBoundarySegments[0] ??
      null,
    [editableBoundarySegments, selectedBoundarySegmentId],
  );
  const selectedBoundaryPointCount =
    selectedBoundarySegment?.points.length ?? 0;
  const selectBoundaryLine = useCallback((id: string) => {
    setSelectedConnectorId("");
    setClickedBoundaryPoint(null);
    setSelectedMarkerId("");
    setSelectedBoundarySegmentId(id);
  }, []);

  const selectMarker = useCallback((id: string) => {
    setSelectedConnectorId("");
    setClickedBoundaryPoint(null);
    setSelectedMarkerId(id);
    markerControlsRef.current?.scrollIntoView({ block: "nearest" });
  }, []);

  const selectShul = useCallback(() => {
    setSelectedConnectorId("");
    setClickedBoundaryPoint(null);
    setSelectedMarkerId("");
  }, []);
  const shulControls = useShulControls(mapRef, access?.role === "admin", isEditing ? selectShul : undefined);

  useEffect(() => {
    if (!isEditing || !showMarkers) {
      setSelectedMarkerId("");
      setSelectedConnectorId("");
    }
  }, [isEditing, showMarkers]);

  useEffect(() => {
    if (!isEditing || !showBoundary) setClickedBoundaryPoint(null);
  }, [isEditing, showBoundary]);

  const markJsonDirty = useCallback(() => {
    setJsonCopyStatus("Copy JSON");
    setJsonOutput("");
  }, []);

  const selectConnector = useCallback((id: string) => {
    setClickedBoundaryPoint(null);
    setSelectedMarkerId("");
    setSelectedConnectorId(id);
  }, []);

  const moveMarkerLabel = useCallback((id: string, x: number, y: number) => {
    setLoadedConfig(current => ({
      ...current,
      boundaryMarkers: current.boundaryMarkers.map(marker => {
        if (marker.id !== id) return marker;
        const [dx, dy] = marker.labelOffsetPx ?? defaultMarkerOffset;
        const labelOffsetPx: [number, number] = [dx + x, dy + y];
        return { ...marker, labelOffsetPx };
      }),
    }));
    markJsonDirty();
  }, [markJsonDirty]);

  useEffect(() => {
    if (!isEditing || !showMarkers || !selectedMarker) return;
    const nudge = (event: KeyboardEvent) => {
      const step = markerSteps.get(event.key);
      if (!step || event.defaultPrevented || event.isComposing || event.altKey ||
          event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element &&
          event.target.closest("input, textarea, select, dialog, [contenteditable]")) return;
      event.preventDefault();
      event.stopPropagation();
      moveMarkerLabel(selectedMarker.id, ...step);
    };
    // Handle arrows before Leaflet pans an unlocked map.
    window.addEventListener("keydown", nudge, true);
    return () => window.removeEventListener("keydown", nudge, true);
  }, [isEditing, showMarkers, selectedMarker, moveMarkerLabel]);

  const waitForFrames = useCallback((count: number) => {
    return new Promise<void>((resolve) => {
      const step = (remaining: number) => {
        if (remaining === 0) {
          resolve();
          return;
        }

        window.requestAnimationFrame(() => step(remaining - 1));
      };

      step(count);
    });
  }, []);

  useEffect(() => {
    if (
      editableMapLabels.length > 0 &&
      !editableMapLabels.some((label) => label.id === selectedMapLabelId)
    ) {
      setSelectedMapLabelId(editableMapLabels[0].id);
    }
  }, [editableMapLabels, selectedMapLabelId]);

  useEffect(() => {
    if (
      editableBoundarySegments.length > 0 &&
      !editableBoundarySegments.some(
        (segment) => segment.id === selectedBoundarySegmentId,
      )
    ) {
      setSelectedBoundarySegmentId(editableBoundarySegments[0].id);
    }
  }, [editableBoundarySegments, selectedBoundarySegmentId]);

  useEffect(() => {
    setSelectedBoundaryPointIndex(0);
  }, [selectedBoundarySegmentId]);

  useEffect(() => {
    if (selectedBoundaryPointCount === 0) {
      setSelectedBoundaryPointIndex(0);
      return;
    }

    if (selectedBoundaryPointIndex >= selectedBoundaryPointCount) {
      setSelectedBoundaryPointIndex(selectedBoundaryPointCount - 1);
    }
  }, [selectedBoundaryPointCount, selectedBoundaryPointIndex]);

  const waitForPrintTiles = useCallback(() => {
    return Promise.all(tileLayersRef.current.filter(layer => layer.isLoading()).map(layer =>
      new Promise<void>(resolve => {
        const finish = () => {
          window.clearTimeout(timeout);
          layer.off("load remove", finish);
          resolve();
        };
        const timeout = window.setTimeout(finish, 3000);
        layer.on("load remove", finish);
      })
    ));
  }, []);

  useEffect(() => {
    if (!mapNodeRef.current || mapRef.current) {
      return;
    }

    const map = L.map(mapNodeRef.current, {
      center: mapBounds.getCenter(),
      zoom: 15,
      minZoom: 13,
      maxZoom: 19,
      zoomDelta: 0.25,
      zoomSnap: 0.1,
      zoomControl: false,
      fadeAnimation: false, // Print and PDF capture start as soon as the tiles load.
    });
    map.createPane("editor-guides");
    map.getPane("editor-guides")!.style.zIndex = "350";
    // Keep the selected label and vertex handles above the wider line hit targets.
    map.createPane("editor-lines").style.zIndex = "610";
    map.createPane("selected-label").style.zIndex = "615";
    map.createPane("editor-handles").style.zIndex = "620";

    tileLayersRef.current = addBasemap(map, roads, cartoBasemapKey);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    const fitInitialView = () => {
      if (document.body.classList.contains(PRINT_PREP_CLASS)) return;
      map.invalidateSize(false);
      map.fitBounds(mapBounds.pad(config.map.screenFitPaddingRatio), {
        animate: false,
        padding: [44, 44],
      });
    };

    fitInitialView();
    const frameId = window.requestAnimationFrame(fitInitialView);
    const timeoutId = window.setTimeout(fitInitialView, 350);
    mapRef.current = map;

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timeoutId);
      map.remove();
      mapRef.current = null;
      tileLayersRef.current = [];
      overlayRef.current = null;
    };
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => mapRef.current?.invalidateSize(false));
    return () => cancelAnimationFrame(frame);
  }, [isEditMode, advanced]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !(isEditing || isPrintPreview) || !isMapLocked) return;
    map.stop();
    return lockMapInteractions([
      map.dragging, map.touchZoom, map.scrollWheelZoom,
      map.doubleClickZoom, map.boxZoom, map.keyboard,
    ]);
  }, [isEditing, isPrintPreview, isMapLocked]);

  useEffect(() => {
    const map = mapRef.current;

    if (!map) {
      return;
    }

    if (overlayRef.current) {
      overlayRef.current.eachLayer(layer => {
        layer.unbindTooltip();
        layer.unbindPopup();
      });
      overlayRef.current.remove();
    }

    const group = L.featureGroup();
    const dragRenderer = isEditing ? L.svg({ pane: "editor-lines", padding: 0.5 }).addTo(map) : undefined;
    const clearClickedPoint = () => setClickedBoundaryPoint(null);
    const clearSelection = () => {
      clearClickedPoint();
      setSelectedConnectorId("");
    };
    if (isEditing) map.on("click", clearSelection);
    const pathDragHandlers: PathDrag[] = [];
    let releaseMap = () => {};
    const lockMap = () => {
      releaseMap();
      releaseMap = lockMapInteractions([
        map.dragging, map.touchZoom, map.scrollWheelZoom,
        map.doubleClickZoom, map.boxZoom, map.keyboard,
      ]);
    };
    if (isEditing && selectedRoad) {
      L.polyline(selectedRoad.points, { pane: "editor-guides", color: "#1685bf", weight: 9, opacity: 0.25, interactive: false }).addTo(group);
    }

    if (showBoundary) {
      editableBoundarySegments.forEach((segment) => {
        const style = { ...boundaryStyles[segment.kind], ...segment.style };
        const vertexMarkers: L.Marker[] = [];
        let innerLine: L.Polyline | undefined;
        let lineHitTarget: L.Polyline | undefined;

        const boundaryLine = L.polyline(segment.points, {
          color: style.color,
          dashArray: style.dashArray,
          lineCap: "round",
          lineJoin: "round",
          opacity: 0.96,
          weight: style.weight,
        }).bindTooltip(`<strong>${escapeHtml(segment.label)}</strong><br />${escapeHtml(segment.note)}`, {
            sticky: true,
          });

        if (isEditing) {
          boundaryLine.on("click", () => selectBoundaryLine(segment.id));
        }

        boundaryLine.addTo(group);
        if (style.innerColor && style.innerWeight) {
          innerLine = L.polyline(segment.points, {
            color: style.innerColor,
            weight: style.innerWeight,
            interactive: false,
            lineCap: "round",
            lineJoin: "round",
          }).addTo(group);
        }

        if (isEditing && segment.id === selectedBoundarySegmentId) {
          segment.points.forEach((point, pointIndex) => {
            const isSelectedPoint = pointIndex === selectedBoundaryPointIndex;
            const vertexMarker = L.marker(point, {
              pane: "editor-handles",
              title: `Boundary point ${pointIndex + 1}`,
              draggable: true,
              icon: L.divIcon({
                className: `boundary-edit-handle${
                  isSelectedPoint ? " boundary-edit-handle-selected" : ""
                }`,
                html: `<span>${pointIndex + 1}</span>`,
                iconAnchor: [9, 9],
                iconSize: [18, 18],
              }),
              interactive: true,
              zIndexOffset: 1200,
            });

            vertexMarker.on("click", () => {
              setSelectedConnectorId("");
              setSelectedMarkerId("");
              setClickedBoundaryPoint({ segment, index: pointIndex });
              setSelectedBoundaryPointIndex(pointIndex);
            });

            vertexMarker.on("dragstart", () => {
              clearClickedPoint();
              lockMap();
              vertexMarker.closeTooltip();
            });

            vertexMarker.on("drag", () => {
              const position = vertexMarker.getLatLng();
              const points = segment.points.map((point, index) => index === pointIndex ? position : L.latLng(point));
              boundaryLine.setLatLngs(points);
              innerLine?.setLatLngs(points);
              lineHitTarget?.setLatLngs(points);
            });

            vertexMarker.on("dragend", () => {
              releaseMap();
              setSelectedConnectorId("");
              const nextPosition = vertexMarker.getLatLng();
              const point: LatLngTuple = [nextPosition.lat, nextPosition.lng];
              const pixel = map.latLngToContainerPoint(nextPosition);
              const tolerance = map.distance(nextPosition, map.containerPointToLatLng(pixel.add([16, 0])));
              const snapped = snapEnabled
                ? nearestRoadPoint(point, selectedRoad ? [selectedRoad] : roads, tolerance)?.point
                : undefined;
              const [lat, lng] = snapped ?? point;

              setSelectedBoundarySegmentId(segment.id);
              setSelectedBoundaryPointIndex(pointIndex);
              setEditableBoundarySegments(current => moveJoinedPoint(current, segment.id, pointIndex,
                [roundCoordinate(lat), roundCoordinate(lng)]));
              markJsonDirty();
            });

            vertexMarker.addTo(group);
            vertexMarkers.push(vertexMarker);
          });
        }

        if (isEditing) {
          // A continuous hit area covers gaps without swallowing nearby label clicks.
          const hitLine = L.polyline(segment.points, {
            renderer: dragRenderer, weight: Math.max(12, style.weight), opacity: 0,
            className: "boundary-drag-target", bubblingMouseEvents: false,
          }).addTo(group);
          lineHitTarget = hitLine;
          const draggable = PathDrag.makeDraggable(hitLine);
          draggable.dragging.enable();
          pathDragHandlers.push(draggable.dragging);
          hitLine.on("add", () => hitLine.getElement()?.setAttribute("aria-label", `Move line: ${segment.label}`));
          hitLine.on("click", () => selectBoundaryLine(segment.id));
          hitLine.on("dragstart", () => {
            clearClickedPoint();
            lockMap();
          });
          hitLine.on("drag", () => {
            const points = hitLine.getLatLngs().flat(2) as L.LatLng[];
            boundaryLine.setLatLngs(points);
            innerLine?.setLatLngs(points);
            vertexMarkers.forEach((marker, index) => marker.setLatLng(points[index]));
          });
          hitLine.on("dragend", () => {
            releaseMap();
            setSelectedConnectorId("");
            const points = (hitLine.getLatLngs().flat(2) as L.LatLng[]).map(point =>
              [roundCoordinate(point.lat), roundCoordinate(point.lng)] as LatLngTuple);
            setEditableBoundarySegments(current => moveLine(current, segment.id, points));
            setSelectedBoundarySegmentId(segment.id);
            markJsonDirty();
          });
        }
      });

      editableMapShapes.forEach((shape) => {
        const polygon = L.polygon(shape.points, {
          color: shape.strokeColor,
          fillColor: shape.fillColor,
          fillOpacity: shape.fillOpacity,
          lineJoin: "round",
          opacity: 0.95,
          weight: shape.weight,
        })
          .bindTooltip(`<strong>${escapeHtml(shape.label)}</strong>`, {
            sticky: true,
          })
          .addTo(group);
        if (isEditing) polygon.on("click", () => setSelectedShapeId(shape.id));
        if (isEditing && shape.id === selectedShapeId) {
          shape.points.forEach((point, index) => {
            const handle = L.marker(point, {
              pane: "editor-handles",
              draggable: true,
              icon: L.divIcon({ className: "shape-edit-handle", html: "<span></span>", iconSize: [12, 12], iconAnchor: [6, 6] }),
              zIndexOffset: 1100,
            }).addTo(group);
            handle.on("dragstart", lockMap);
            handle.on("dragend", () => {
              releaseMap();
              setSelectedConnectorId("");
              const p = handle.getLatLng();
              setEditableMapShapes(current => current.map(s => s.id === shape.id ? {
                ...s, points: s.points.map((v, i) => i === index ? [roundCoordinate(p.lat), roundCoordinate(p.lng)] : v),
              } : s));
              markJsonDirty();
            });
          });
        }
      });
    }

    const labelMarkers = new Map<string, { marker: L.Marker; rotation: number }>();
    if (showMarkers) {
      boundaryMarkers.forEach((marker) => {
        const markerLayer = L.circleMarker(marker.position, {
          pane: "tooltipPane", // Keep dots visible above nearby callouts on small screens.
          radius: 2,
          color: "#17212f",
          fillColor: "#222222",
          fillOpacity: 1,
          opacity: 1,
          weight: 0,
        });

        // Keep the number a fixed pixel distance from the dot at every zoom.
        const [dx, dy] = marker.labelOffsetPx ?? defaultMarkerOffset;
        const number = L.marker(marker.position, {
          pane: "tooltipPane",
          title: marker.description,
          draggable: isEditing,
          keyboard: isEditing,
          interactive: isEditing,
          icon: L.divIcon({
            className: isEditing && marker.id === selectedMarkerId ? "marker-label marker-selected" : "marker-label",
            html: escapeHtml(marker.label),
            iconSize: [24, 16],
            iconAnchor: [12 - dx, 8 - dy],
          }),
        }).addTo(group);
        if (isEditing) {
          markerLayer.on("click", () => selectMarker(marker.id));
          number.on("click", () => selectMarker(marker.id));
          number.on("dragstart", lockMap);
          number.on("dragend", () => {
            releaseMap();
            const delta = map.latLngToLayerPoint(number.getLatLng()).subtract(map.latLngToLayerPoint(marker.position));
            clearSelection();
            setSelectedMarkerId(marker.id);
            moveMarkerLabel(marker.id, delta.x, delta.y);
          });
        } else {
          markerLayer.bindPopup(`<strong>${escapeHtml(marker.label)}</strong><br />${escapeHtml(marker.description)}`);
        }
        markerLayer.addTo(group);
      });

      editableMapLabels.forEach((label) => {
        const isSelectedLabel = isEditing && !selectedConnectorId && label.id === selectedMapLabelId;
        const iconWidth = getLabelWidth(label);
        const iconHeight = label.variant === "callout" ? 64 : 24;

        const labelMarker = L.marker(label.position, {
          title: label.label,
          draggable: isEditing,
          pane: isSelectedLabel ? "selected-label" : "markerPane",
          icon: L.divIcon({
            className: `map-text-label map-text-label-${label.variant}${
              isEditing ? " map-label-editing" : ""
            }${isSelectedLabel ? " map-label-selected" : ""}`,
            html: `<span class="map-label-box"${getMapLabelBoxStyle(label)}>${escapeHtml(
              label.label,
            )}</span>`,
            iconAnchor: [label.rotationDeg ? 0 : iconWidth / 2, 0],
            iconSize: [iconWidth, iconHeight],
          }),
          interactive: isEditing,
        });

        if (isSelectedLabel) {
          labelMarker.on("add", () => {
            addLabelResizeHandles(labelMarker.getElement()!, label, iconWidth, () => {
              clearClickedPoint();
              lockMap();
            }, (widthPx, offset) => {
              releaseMap();
              if (widthPx === iconWidth) return;
              const anchor = map.unproject(map.project(label.position).add(offset));
              const position: LatLngTuple = [roundCoordinate(anchor.lat), roundCoordinate(anchor.lng)];
              setEditableMapLabels(current => current.map(item =>
                item.id === label.id ? { ...item, widthPx, position } : item
              ));
              markJsonDirty();
            });
          });
        }

        if (isEditing) {
          labelMarker.on("dragstart", () => {
            clearClickedPoint();
            lockMap();
          });
          labelMarker.on("click", () => {
            clearSelection();
            setSelectedMapLabelId(label.id);
          });

          labelMarker.on("dragend", () => {
            releaseMap();
            setSelectedConnectorId("");
            const nextPosition = labelMarker.getLatLng();

            setSelectedMapLabelId(label.id);
            setEditableMapLabels((currentLabels) =>
              currentLabels.map((currentLabel) =>
                currentLabel.id === label.id
                  ? {
                      ...currentLabel,
                      position: [
                        roundCoordinate(nextPosition.lat),
                        roundCoordinate(nextPosition.lng),
                      ],
                    }
                  : currentLabel,
              ),
            );
            markJsonDirty();
          });
        }

        labelMarker.addTo(group);
        labelMarkers.set(label.id, { marker: labelMarker, rotation: label.rotationDeg ?? 0 });
      });
    }

    group.addTo(map);
    const removeConnectors = showMarkers && connectors?.length
      ? addConnectors(map, group, labelMarkers, connectors, dragRenderer && {
          renderer: dragRenderer, selectedId: selectedConnectorId, select: selectConnector,
          lock: lockMap, release: () => releaseMap(),
          update: line => {
            selectConnector(line.id);
            setLoadedConfig(current => ({
              ...current, connectors: current.connectors?.map(item => item.id === line.id ? line : item),
            }));
            markJsonDirty();
          },
        })
      : undefined;
    overlayRef.current = group;
    return () => {
      removeConnectors?.();
      map.off("click", clearSelection);
      releaseMap();
      pathDragHandlers.forEach(handler => handler.disable());
      group.eachLayer(layer => {
        layer.unbindTooltip();
        layer.unbindPopup();
      });
      group.remove();
      dragRenderer?.remove();
      if (overlayRef.current === group) overlayRef.current = null;
    };
  }, [
    editableBoundarySegments,
    editableMapLabels,
    isEditing,
    snapEnabled,
    selectedRoad,
    editableMapShapes,
    selectedShapeId,
    boundaryStyles,
    boundaryMarkers,
    connectors,
    selectedConnectorId,
    selectConnector,
    selectedMarkerId,
    selectMarker,
    moveMarkerLabel,
    markJsonDirty,
    selectedBoundarySegmentId,
    selectedBoundaryPointIndex,
    selectBoundaryLine,
    selectedMapLabelId,
    showBoundary,
    showMarkers,
  ]);

  const fitToBoundary = useCallback(
    (forPrint = false, zoomPercent = printZoomPercent) => {
      const map = mapRef.current;

      if (!map) {
        return;
      }

      map.invalidateSize(false);

      if (forPrint) {
        const printPadding = L.point(4, 4);
        const bounds = boundsRef.current.pad(config.map.printFitPaddingRatio);
        const fitZoom = map.getBoundsZoom(bounds, false, printPadding);
        const zoomOffset = (zoomPercent - 100) / 25;
        const nextZoom = Math.min(
          map.getMaxZoom(),
          Math.max(map.getMinZoom(), fitZoom + zoomOffset),
        );

        map.setView(bounds.getCenter(), nextZoom, { animate: false });
        return;
      }

      map.fitBounds(boundsRef.current.pad(config.map.screenFitPaddingRatio), {
        animate: false,
        padding: [44, 44],
      });
    },
    [config.map, printZoomPercent],
  );

  const enterPrintPrep = useCallback(async (zoomPercent = printZoomPercent) => {
    document.body.classList.add(PRINT_PREP_CLASS);
    await waitForFrames(2);
    fitToBoundary(true, zoomPercent);
    await waitForFrames(2);
    fitToBoundary(true, zoomPercent);
    await waitForPrintTiles();
    await waitForFrames(2);
  }, [fitToBoundary, printZoomPercent, waitForFrames, waitForPrintTiles]);

  const exitPrintPrep = useCallback(() => {
    document.body.classList.remove(PRINT_PREP_CLASS);
    window.requestAnimationFrame(() => fitToBoundary(false));
  }, [fitToBoundary]);

  useEffect(() => {
    const preparePrint = () => {
      if (document.body.classList.contains(PRINT_PREP_CLASS)) return;
      document.body.classList.add(PRINT_PREP_CLASS);
      fitToBoundary(true, printZoomPercent);
    };

    const finishPrint = () => {
      setIsPrintPreview(false);
      exitPrintPrep();
    };

    window.addEventListener("beforeprint", preparePrint);
    window.addEventListener("afterprint", finishPrint);

    return () => {
      window.removeEventListener("beforeprint", preparePrint);
      window.removeEventListener("afterprint", finishPrint);
    };
  }, [exitPrintPrep, fitToBoundary, printZoomPercent]);

  useEffect(() => {
    if (!isPrintPreview) {
      return;
    }

    let canceled = false;

    const refreshPrintPreview = async () => {
      document.body.classList.add(PRINT_PREP_CLASS);
      await waitForFrames(2);

      if (canceled) {
        return;
      }

      fitToBoundary(true, printZoomPercent);
      await waitForFrames(1);

      if (!canceled) {
        fitToBoundary(true, printZoomPercent);
      }
    };

    refreshPrintPreview();

    return () => {
      canceled = true;
    };
  }, [fitToBoundary, isPrintPreview, printZoomPercent, waitForFrames]);

  const openPrintPreview = useCallback(() => {
    setShowBoundary(true);
    setShowMarkers(true);
    setIsPrintEditing(false);
    setIsPrintPreview(true);
  }, []);

  const closePrintPreview = useCallback(() => {
    setIsPrintPreview(false);
    exitPrintPrep();
  }, [exitPrintPrep]);

  useEffect(() => {
    if (jsonCopyStatus !== "Copied") {
      return;
    }

    const timeoutId = window.setTimeout(
      () => setJsonCopyStatus("Copy JSON"),
      1800,
    );

    return () => window.clearTimeout(timeoutId);
  }, [jsonCopyStatus]);

  const updatePrintZoom = useCallback((value: string) => {
    const nextValue = Number(value);

    if (Number.isNaN(nextValue)) {
      return;
    }

    setPrintZoomPercent(
      Math.min(
        printPreviewDefaults.maxZoomPercent,
        Math.max(printPreviewDefaults.minZoomPercent, nextValue),
      ),
    );
    markJsonDirty();
  }, [markJsonDirty, printPreviewDefaults]);

  const updateSelectedMapLabelFontSize = useCallback(
    (value: string) => {
      if (!selectedMapLabel) {
        return;
      }

      const nextValue = Number(value);

      if (Number.isNaN(nextValue)) {
        return;
      }

      const fontSizePt = roundFontSize(clampNumber(nextValue, 4, 18));

      setEditableMapLabels((currentLabels) =>
        currentLabels.map((label) =>
          label.id === selectedMapLabel.id ? { ...label, fontSizePt } : label,
        ),
      );
      markJsonDirty();
    },
    [markJsonDirty, selectedMapLabel],
  );

  const updateSelectedMapLabelFontWeight = useCallback(
    (value: string) => {
      if (!selectedMapLabel) {
        return;
      }

      const nextValue = Number(value);

      if (Number.isNaN(nextValue)) {
        return;
      }

      const fontWeight = Math.round(clampNumber(nextValue, 300, 950));

      setEditableMapLabels((currentLabels) =>
        currentLabels.map((label) =>
          label.id === selectedMapLabel.id ? { ...label, fontWeight } : label,
        ),
      );
      markJsonDirty();
    },
    [markJsonDirty, selectedMapLabel],
  );

  const updateSelectedBoundaryKind = useCallback(
    (value: BoundaryKind) => {
      if (!selectedBoundarySegment) {
        return;
      }

      setEditableBoundarySegments((currentSegments) =>
        currentSegments.map((segment) =>
          segment.id === selectedBoundarySegment.id
            ? { ...segment, kind: value, style: value === segment.kind ? segment.style : undefined }
            : segment,
        ),
      );
      markJsonDirty();
    },
    [markJsonDirty, selectedBoundarySegment],
  );

  const addBoundaryPoint = useCallback(() => {
    if (!selectedBoundarySegment || selectedBoundaryPointCount === 0) {
      return;
    }

    const pointIndex = Math.round(
      clampNumber(selectedBoundaryPointIndex, 0, selectedBoundaryPointCount - 1),
    );
    const points = selectedBoundarySegment.points;
    let insertIndex = pointIndex + 1;
    let nextPoint: LatLngTuple;

    if (pointIndex < points.length - 1) {
      nextPoint = getPointBetween(points[pointIndex], points[pointIndex + 1]);
    } else if (pointIndex > 0) {
      insertIndex = pointIndex;
      nextPoint = getPointBetween(points[pointIndex - 1], points[pointIndex]);
    } else {
      nextPoint = [...points[pointIndex]] as LatLngTuple;
    }

    setEditableBoundarySegments((currentSegments) =>
      currentSegments.map((segment) =>
        segment.id === selectedBoundarySegment.id
          ? {
              ...segment,
              points: [
                ...segment.points.slice(0, insertIndex),
                nextPoint,
                ...segment.points.slice(insertIndex),
              ],
            }
          : segment,
      ),
    );
    setSelectedBoundaryPointIndex(insertIndex);
    markJsonDirty();
  }, [
    markJsonDirty,
    selectedBoundaryPointCount,
    selectedBoundaryPointIndex,
    selectedBoundarySegment,
  ]);

  const removeBoundaryPoint = useCallback(() => {
    if (!selectedBoundarySegment || selectedBoundaryPointCount <= 2) {
      return false;
    }

    const pointIndex = Math.round(
      clampNumber(selectedBoundaryPointIndex, 0, selectedBoundaryPointCount - 1),
    );
    const nextSelectedIndex = Math.min(pointIndex, selectedBoundaryPointCount - 2);

    setEditableBoundarySegments((currentSegments) =>
      currentSegments.map((segment) =>
        segment.id === selectedBoundarySegment.id
          ? {
              ...segment,
              points: segment.points.filter((_, index) => index !== pointIndex),
            }
          : segment,
      ),
    );
    setClickedBoundaryPoint(null);
    setSelectedBoundaryPointIndex(nextSelectedIndex);
    markJsonDirty();
    return true;
  }, [
    markJsonDirty,
    selectedBoundaryPointCount,
    selectedBoundaryPointIndex,
    selectedBoundarySegment,
  ]);

  const resetSelectedMapLabelTypography = useCallback(() => {
    if (!selectedMapLabel) {
      return;
    }

    setEditableMapLabels((currentLabels) =>
      currentLabels.map((label) => {
        if (label.id !== selectedMapLabel.id) {
          return label;
        }

        const nextLabel = { ...label };

        delete nextLabel.fontSizePt;
        delete nextLabel.fontWeight;

        return nextLabel;
      }),
    );
    markJsonDirty();
  }, [markJsonDirty, selectedMapLabel]);

  const resetBoundarySegments = useCallback(() => {
    setEditableBoundarySegments(structuredClone(config.boundarySegments));
    setSelectedBoundaryPointIndex(0);
    markJsonDirty();
  }, [markJsonDirty, config]);

  function replaceLabels(labels: MapLabel[]) {
    setEditableMapLabels(labels);
    const ids = new Set(labels.map(label => label.id));
    setLoadedConfig(current => ({
      ...current,
      connectors: current.connectors?.filter(line =>
        line.ends.every(end => Array.isArray(end) || ids.has(end.labelId))),
    }));
    setSelectedConnectorId("");
    markJsonDirty();
  }

  const buildUpdatedConfig = useCallback(
    () => ({
      ...config,
      mapShapes: editableMapShapes,
      map: {
        ...config.map,
        printPreview: {
          ...config.map.printPreview,
          defaultZoomPercent: printZoomPercent,
        },
      },
      boundarySegments: editableBoundarySegments,
      mapLabels: editableMapLabels,
    }),
    [config, editableMapShapes, editableBoundarySegments, editableMapLabels, printZoomPercent],
  );

  const copyUpdatedJson = useCallback(async () => {
    const updatedJson = JSON.stringify(buildUpdatedConfig(), null, 2);

    try {
      await writeClipboardText(updatedJson);
      setJsonOutput("");
      setJsonCopyStatus("Copied");
    } catch {
      setJsonOutput(updatedJson);
      setJsonCopyStatus("JSON ready");
    }
  }, [buildUpdatedConfig]);

  const draftJson = useMemo(() => JSON.stringify(buildUpdatedConfig()), [buildUpdatedConfig]);
  const draft = useDraft(initial, access?.email, draftJson);

  const stepHistory = useCallback((direction: -1 | 1) => {
    const next = historyIndex.current + direction;
    const snapshot = historyRef.current[next];
    if (!snapshot) return false;
    setClickedBoundaryPoint(null);
    restoringHistory.current = true;
    historyIndex.current = next;
    setSelectedConnectorId("");
    setSelectedMarkerId("");
    setLoadedConfig(snapshot.config);
    setEditableBoundarySegments(snapshot.segments);
    setEditableMapLabels(snapshot.labels);
    setEditableMapShapes(snapshot.shapes);
    setPrintZoomPercent(snapshot.zoom);
    setHistoryVersion(v => v + 1);
    markJsonDirty();
    setEditorStatus(direction < 0 ? "Undone" : "Redone");
    return true;
  }, [markJsonDirty]);

  const deleteSelectedMarker = useCallback(() => {
    if (!selectedMarker || !showMarkers) return;
    setLoadedConfig(current => ({
      ...current,
      boundaryMarkers: current.boundaryMarkers.filter(marker => marker.id !== selectedMarker.id),
    }));
    setSelectedMarkerId("");
    markJsonDirty();
    setEditorStatus(`Deleted marker ${selectedMarker.label}.`);
  }, [markJsonDirty, selectedMarker, showMarkers]);

  const deleteSelectedBoundary = useCallback(() => {
    if (!showBoundary || !selectedBoundarySegment || editableBoundarySegments.length <= 1) return false;

    setClickedBoundaryPoint(null);
    setEditableBoundarySegments(current => current.filter(segment => segment.id !== selectedBoundarySegment.id));
    markJsonDirty();
    setEditorStatus(`Deleted line: ${selectedBoundarySegment.label}.`);
    return true;
  }, [editableBoundarySegments.length, markJsonDirty, selectedBoundarySegment, showBoundary]);

  const isTwoPointLine = selectedBoundaryPointCount === 2;
  const isLastLine = editableBoundarySegments.length === 1;

  function deleteConnector() {
    setLoadedConfig(current => ({
      ...current, connectors: current.connectors?.filter(line => line.id !== selectedConnectorId),
    }));
    setSelectedConnectorId("");
    markJsonDirty();
  }

  function requestPointRemoval() {
    if (!showBoundary || !selectedBoundarySegment) return;
    if (!isTwoPointLine) {
      removeBoundaryPoint();
      return;
    }
    if (isLastLine) {
      window.alert("The map needs at least one boundary line with two points. Add another line or move this endpoint.");
      return;
    }
    if (window.confirm(`This line has only two points. Delete the entire line “${selectedBoundarySegment.label}”?`)) {
      deleteSelectedBoundary();
    }
  }

  useEffect(() => {
    if (!isEditing) return;

    const handleEditorShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;

      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
          target.matches("textarea, input:not([type]), input:is([type=text], [type=search], [type=number], [type=email], [type=tel], [type=url], [type=password])"))) return;

      if (event.ctrlKey !== event.metaKey && event.key.toLowerCase() === "z") {
        if (stepHistory(event.shiftKey ? 1 : -1)) event.preventDefault();
      } else if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.repeat &&
          (event.key === "Delete" || event.key === "Backspace")) {
        if (showMarkers && selectedConnector) {
          event.preventDefault();
          deleteConnector();
        } else if (showMarkers && selectedMarker) {
          event.preventDefault();
          deleteSelectedMarker();
        } else if (showBoundary && clickedBoundaryPoint?.segment === selectedBoundarySegment &&
                   clickedBoundaryPoint.index === selectedBoundaryPointIndex) {
          event.preventDefault();
          requestPointRemoval();
        }
      }
    };

    window.addEventListener("keydown", handleEditorShortcut);
    return () => window.removeEventListener("keydown", handleEditorShortcut);
  }, [clickedBoundaryPoint, deleteConnector, deleteSelectedMarker, isEditing, requestPointRemoval, selectedBoundaryPointIndex,
      selectedBoundarySegment, selectedMarker, showBoundary, showMarkers, stepHistory]);

  function patchLabel(patch: Partial<MapLabel>) {
    if (!selectedMapLabel) return;
    setEditableMapLabels(current => current.map(label => label.id === selectedMapLabel.id ? { ...label, ...patch } : label));
    markJsonDirty();
  }

  function resizeAreaWidth(factor: number) {
    if (!selectedShape) return;
    const center = L.latLngBounds(selectedShape.points).getCenter().lng;
    const points = selectedShape.points.map(([lat, lng]): LatLngTuple =>
      [lat, roundCoordinate(center + (lng - center) * factor)]
    );
    if (points.some(([, lng]) => Math.abs(lng) > 180)) {
      setEditorStatus("This width would move the area outside the map.");
      return;
    }
    setEditableMapShapes(current => current.map(shape =>
      shape.id === selectedShape.id ? { ...shape, points } : shape
    ));
    markJsonDirty();
  }

  function addTextBox() {
    const center = mapRef.current?.getCenter();
    if (!center) return;
    const label: MapLabel = { id: `note-${crypto.randomUUID()}`, label: "New note", variant: "callout",
      position: [roundCoordinate(center.lat), roundCoordinate(center.lng)], widthPx: 150, fontSizePt: 7.4, fontWeight: 600 };
    setEditableMapLabels(current => [...current, label]);
    setSelectedConnectorId("");
    setSelectedMapLabelId(label.id);
    setShowMarkers(true);
    markJsonDirty();
  }

  function addAreaBox() {
    const map = mapRef.current;
    if (!map) return;
    const center = map.latLngToContainerPoint(map.getCenter());
    const points = [[-35,-40],[35,-40],[35,40],[-35,40]].map(([x,y]): LatLngTuple => {
      const point = map.containerPointToLatLng(center.add([x,y]));
      return [roundCoordinate(point.lat), roundCoordinate(point.lng)];
    });
    const shape: MapShape = { id: `area-${crypto.randomUUID()}`, label: "New area", points,
      strokeColor: "#aa4841", fillColor: "#ffffff", fillOpacity: 0, weight: 2 };
    setEditableMapShapes(current => [...current, shape]);
    setSelectedConnectorId("");
    setSelectedShapeId(shape.id);
    setShowBoundary(true);
    markJsonDirty();
  }

  function addConnector() {
    const map = mapRef.current;
    if (!map) return;
    const center = map.latLngToContainerPoint(map.getCenter());
    const end = (x: number, y: number) => mapPoint(map.containerPointToLatLng(center.add([x, y])));
    const line: Connector = { id: crypto.randomUUID(), ends: [end(-55, 30), end(55, -30)] };
    setLoadedConfig(current => ({ ...current, connectors: [...(current.connectors ?? []), line] }));
    setShowMarkers(true);
    selectConnector(line.id);
    markJsonDirty();
  }

  function addBoundaryLine() {
    const map = mapRef.current;
    if (!map) return;
    const center = map.latLngToContainerPoint(map.getCenter());
    const points = [-40,40].map(x => {
      const p = map.containerPointToLatLng(center.add([x,0]));
      return [roundCoordinate(p.lat), roundCoordinate(p.lng)] as LatLngTuple;
    });
    const segment: BoundarySegment = { id: `boundary-${crypto.randomUUID()}`, label: "New boundary", kind: "fullStreet", points, note: "" };
    setEditableBoundarySegments(current => [...current, segment]);
    selectBoundaryLine(segment.id);
    setShowBoundary(true);
    markJsonDirty();
  }

  function splitLine() {
    if (!selectedBoundarySegment || selectedBoundaryPointIndex < 1 || selectedBoundaryPointIndex >= selectedBoundaryPointCount - 1) return;
    const index = selectedBoundaryPointIndex;
    const id = `boundary-${crypto.randomUUID()}`;
    setEditableBoundarySegments(current => current.flatMap(s => s.id !== selectedBoundarySegment.id ? [s] : [
      { ...s, points: s.points.slice(0, index + 1) },
      { ...s, id, label: `${s.label} (continued)`, points: s.points.slice(index) },
    ]));
    setSelectedBoundarySegmentId(id);
    markJsonDirty();
  }

  function snapPoint() {
    if (!selectedBoundarySegment) return;
    const match = nearestRoadPoint(selectedBoundarySegment.points[selectedBoundaryPointIndex], selectedRoad ? [selectedRoad] : roads, 80);
    if (!match) { setEditorStatus("No road within 80 m of this point."); return; }
    setEditableBoundarySegments(current => moveJoinedPoint(current, selectedBoundarySegment.id, selectedBoundaryPointIndex, match.point));
    setEditorStatus(`Point snapped to ${match.road.name}.`);
    markJsonDirty();
  }

  function snapLine() {
    if (!selectedBoundarySegment || !selectedRoad) return;
    try {
      const points = followRoad(selectedBoundarySegment.points, selectedRoad);
      setEditableBoundarySegments(current => replaceLine(current, selectedBoundarySegment.id, points));
      setSelectedBoundaryPointIndex(0);
      setEditorStatus(`Line follows ${selectedRoad.name} (${points.length} points).`);
      markJsonDirty();
    } catch (error) { setEditorStatus(error instanceof Error ? error.message : "Unable to snap this line."); }
  }

  function downloadJson() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(buildUpdatedConfig(), null, 2) + "\n"], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "eruvConfig.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setEditorStatus("JSON exported.");
  }

  function loadDraft(next: EruvConfig, message: string, base = draft.version) {
    draft.setBase(base);
    applyConfig(next, message);
  }

  function applyConfig(next: EruvConfig, message: string) {
    setSelectedConnectorId("");
    setClickedBoundaryPoint(null);
    setSelectedMarkerId("");
    setSelectedBoundaryPointIndex(0);
    setLoadedConfig(next);
    setEditableBoundarySegments(structuredClone(next.boundarySegments));
    setEditableMapLabels(structuredClone(next.mapLabels));
    setEditableMapShapes(structuredClone(next.mapShapes));
    setPrintZoomPercent(next.map.printPreview.defaultZoomPercent);
    setSelectedBoundarySegmentId(next.boundarySegments[0].id);
    setSelectedMapLabelId(next.mapLabels[0]?.id ?? "");
    setSelectedShapeId("");
    markJsonDirty();
    setEditorStatus(message);
    requestAnimationFrame(() => mapRef.current?.fitBounds(L.latLngBounds(next.boundarySegments.flatMap(s => s.points)), { padding: [40,40] }));
  }

  async function importJson(file?: File) {
    if (!file) return;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("JSON must be smaller than 2 MB.");
      loadDraft(parseConfig(await file.text()), `Imported ${file.name}.`);
    } catch (error) { setEditorStatus(error instanceof Error ? error.message : "Unable to import JSON."); }
    if (importInputRef.current) importInputRef.current.value = "";
  }

  function openEditor() {
    setIsEditMode(true);
    setShowBoundary(true);
    setShowMarkers(true);
  }

  function updatePrintBorders(enabled: boolean) {
    setPrintBorders(enabled);
    try { localStorage.setItem(PRINT_BORDERS_KEY, String(enabled)); }
    catch { /* Keep the selection for this session if storage is blocked. */ }
  }

  async function prepareSheet() {
    setShowBoundary(true);
    setShowMarkers(true);
    await enterPrintPrep(printZoomPercent);
  }

  async function handlePrint() {
    await prepareSheet();
    window.print();
  }

  async function handleDownload() {
    setDownloadError(false);
    setDownloading(true);
    try {
      const { downloadMap } = await import("./downloadMap");
      await prepareSheet();
      if (sheetRef.current) await downloadMap(sheetRef.current);
    } catch {
      setDownloadError(true);
    } finally {
      exitPrintPrep();
      setDownloading(false);
    }
  }

  function resetPrintZoom() {
    setPrintZoomPercent(printPreviewDefaults.defaultZoomPercent);
    markJsonDirty();
  }

  return (
    <>
      <main ref={sheetRef} className={`app-shell${isEditMode && !isPrintPreview ? " editing" : ""}${advanced ? "" : " compact"}`} data-print-borders={printBorders}>
        <aside className="info-panel" aria-label="Brookwood eruv information">
        <section className="control-grid map-actions" aria-label="Map actions">
          <button type="button" onClick={handlePrint} disabled={downloading}>
            <Printer size={17} aria-hidden="true" /> Print
          </button>
          <button type="button" onClick={handleDownload} disabled={downloading} title="Download map as PDF">
            <Download size={17} aria-hidden="true" /> {downloading ? "Saving…" : "Download"}
          </button>
          {downloadError && <span role="alert" className="full-action">Couldn’t download the map. Try Print and choose Save as PDF.</span>}
          <button type="button" className="full-action advanced-toggle" aria-expanded={advanced}
            aria-controls="advanced-options" onClick={() => setAdvanced(!advanced)}>
            Advanced <ChevronDown size={16} aria-hidden="true" />
          </button>
        </section>
        <div id="advanced-options">
        {draft.dates && <div className="publication-date">
          <span>Published {draft.dates.english} · </span>
          <bdi dir="rtl" lang="he">{draft.dates.hebrew}</bdi>
        </div>}
        <section className="brand-block">
          <div className="brand-kicker">
            <ShieldCheck size={18} aria-hidden="true" />
            {config.kicker}
          </div>
          <h1>{config.title}</h1>
          <p>
            <span className="english-title">{config.englishTitle}</span>
            {config.subtitle}
          </p>
        </section>

        <section className="contact-strip" aria-label="Hotline">
          <Phone size={18} aria-hidden="true" />
          <span>Hotline</span>
          <a href={`tel:${config.hotline.replace(/[^\d+]/g, "")}`}>
            {config.hotline}
          </a>
        </section>

        <section className="vaad-card" aria-label="Vaad ha-eruv">
          <h2>{config.vaadTitle}</h2>
          <ul>
            {config.vaadMembers.map((member, index) => (
              <li key={index}>{member}</li>
            ))}
          </ul>
        </section>

        <section className="control-grid" aria-label="Map controls">
          <button type="button" onClick={() => fitToBoundary()}>
            <Crosshair size={17} aria-hidden="true" />
            Fit area
          </button>
          <button type="button" onClick={openPrintPreview}>
            <Printer size={17} aria-hidden="true" />
            Print preview
          </button>
          {account}
          {canEdit && <button type="button" onClick={openEditor} className="full-action">
            <Pencil size={17} aria-hidden="true" /> Edit map{access && draft.dirty ? " · Unsaved" : access && draft.drafts.length ? " · Recover draft" : ""}
          </button>}
          <button
            type="button"
            aria-pressed={showBoundary}
            onClick={() => setShowBoundary((current) => !current)}
          >
            <Route size={17} aria-hidden="true" />
            Boundary
          </button>
          <button
            type="button"
            aria-pressed={showMarkers}
            onClick={() => setShowMarkers((current) => !current)}
          >
            <MapPinned size={17} aria-hidden="true" />
            Markers
          </button>
          {!isEditing && shulControls}
        </section>

        <section className="legend-card" aria-label="Boundary legend">
          <div className="section-title">
            <Route size={17} aria-hidden="true" />
            Legend
          </div>
          {(Object.entries(boundaryStyles) as [BoundaryKind, typeof boundaryStyles[BoundaryKind]][]).map(
            ([kind, style]) => (
              <div className="legend-row" key={kind}>
                <svg
                  width="100%"
                  height={style.weight}
                  overflow="visible"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <line
                    x2="100%" y1="50%" y2="50%"
                    stroke={style.color}
                    strokeWidth={style.weight}
                    strokeDasharray={style.dashArray}
                    strokeOpacity={0.96}
                  />
                  {style.innerColor && style.innerWeight && (
                    <line
                      x2="100%" y1="50%" y2="50%"
                      stroke={style.innerColor}
                      strokeWidth={style.innerWeight}
                    />
                  )}
                </svg>
                <span>{style.label}</span>
              </div>
            ),
          )}
          <div className="legend-row marker-legend-row">
            <span className="legend-marker-dot" aria-hidden="true" />
            <span>{config.markerLegendLabel}</span>
          </div>
        </section>

        <section className="notice-card">
          <div className="section-title warning-title">
            <AlertTriangle size={17} aria-hidden="true" />
            Boundary Notes
          </div>
          <ul>
            {config.notes.map((note, index) => (
              <li key={index}>
                {note.split(/\*\*([^*]+)\*\*/g).map((part, i) =>
                  i % 2 === 1 ? <strong key={i}>{part}</strong> : part
                )}
              </li>
            ))}
          </ul>
        </section>

        <footer className="app-footer">
          <a href={sourceCodeUrl}>Source code</a>
        </footer>
        </div>
        </aside>

        <section className="map-stage" aria-label="Interactive eruv map">
          <div className="map-toolbar">
            <span>{config.areaLabel}</span>
            <span>{config.municipality}</span>
          </div>
          <div ref={mapNodeRef} className="map-canvas" />
        </section>
      </main>

      {isEditing || isPrintPreview ? (
        <aside className={isPrintPreview ? "print-preview-controls" : "editor-controls"} aria-label={isPrintPreview ? "Print preview controls" : "Map editor"}>
          <div className="print-preview-title">
            <SlidersHorizontal size={17} aria-hidden="true" />
            {isPrintPreview ? "Print preview" : "Edit map"}
            {isPrintPreview && <button type="button" className="primary-action print-preview-print" onClick={handlePrint}>
              <Printer size={16} aria-hidden="true" /> Print
            </button>}
            <button type="button" className="editor-close" title={isPrintPreview ? "Close print preview" : "Close editor"} aria-label={isPrintPreview ? "Close print preview" : "Close editor"} onClick={() => isPrintPreview ? closePrintPreview() : setIsEditMode(false)}><X size={18} /></button>
          </div>
          {access && isEditing && <div className="publishing">
            <button type="button" className="publish-button" disabled={draft.busy || !draft.dirty || draft.stale}
              onClick={draft.publish}><Save size={16}/>{draft.busy ? "Saving…" : "Save & Publish"}</button>
            <div role="status">{draft.dirty ? "Unpublished changes" : "Published · version " + draft.version}</div>
            {draft.error && <span role="alert">{draft.error}</span>}
            {draft.warning && <span role="alert">{draft.warning}</span>}
            {draft.stale && <div role="alert">
              This draft is based on an older map. Export it before returning to the latest version.
              <button onClick={() => location.reload()}>Reload published map</button>
            </div>}
            {draft.drafts.map(item => <div className="draft" key={item.key}>
              <span>Draft from {new Date(item.time).toLocaleString()} · v{item.base}</span>
              <button disabled={draft.busy} onClick={() => {
                if (draft.dirty && !confirm("Replace your current changes with this draft?")) return;
                try {
                  loadDraft(parseConfig(item.json), "Draft recovered.", item.base);
                  draft.remove(item);
                } catch { setEditorStatus("This draft is invalid."); }
              }}>Recover draft</button>
              <button onClick={() => { if (confirm("Discard this saved draft?")) draft.remove(item); }}>Discard</button>
            </div>)}
            <Management access={access} version={draft.version} load={loadDraft}/>
            {shulControls}
          </div>}
          <div className="preview-map-controls">
          {canEdit && isPrintPreview && <label className="snap-toggle">
            <input type="checkbox" checked={isPrintEditing} onChange={event => setIsPrintEditing(event.currentTarget.checked)}/> Edit map in preview
          </label>}
          <div className="editor-commands" data-history-version={historyVersion}>
            {isEditing && <>
              <button type="button" title="Undo (Ctrl+Z / Cmd+Z)" aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" disabled={historyIndex.current <= 0} onClick={() => stepHistory(-1)}><Undo2 size={17}/></button>
              <button type="button" title="Redo (Ctrl+Shift+Z / Cmd+Shift+Z)" aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" disabled={historyIndex.current >= historyRef.current.length - 1} onClick={() => stepHistory(1)}><Redo2 size={17}/></button>
            </>}
            <button type="button" title="Fit boundary" aria-label="Fit boundary" onClick={() => fitToBoundary(isPrintPreview)}><Crosshair size={17}/></button>
            {!isPrintPreview && <button type="button" title="Print preview" aria-label="Print preview" onClick={openPrintPreview}><Printer size={17}/></button>}
          </div>
          <label className="snap-toggle"><input type="checkbox" checked={isMapLocked} onChange={event => setIsMapLocked(event.currentTarget.checked)}/> Lock map position</label>
          {isPrintPreview && <label className="snap-toggle">
            <input type="checkbox" checked={printBorders} onChange={event => updatePrintBorders(event.currentTarget.checked)}/> Print text box borders
          </label>}
          </div>
          {isPrintPreview && <div className="print-zoom-control">
            <label htmlFor="print-zoom-range">Map zoom</label>
            <input
              id="print-zoom-range"
              type="range"
              min={printPreviewDefaults.minZoomPercent}
              max={printPreviewDefaults.maxZoomPercent}
              step={printPreviewDefaults.stepPercent}
              value={printZoomPercent}
              onChange={(event) => updatePrintZoom(event.currentTarget.value)}
            />
            <label className="print-zoom-value">
              <input
                type="number"
                aria-label="Map zoom percent"
                min={printPreviewDefaults.minZoomPercent}
                max={printPreviewDefaults.maxZoomPercent}
                step={printPreviewDefaults.stepPercent}
                value={printZoomPercent}
                onChange={(event) => updatePrintZoom(event.currentTarget.value)}
              />
              <span aria-hidden="true">%</span>
            </label>
            <button type="button" className="print-zoom-reset" title="Reset zoom" aria-label="Reset zoom" onClick={resetPrintZoom}>
              <RotateCcw size={16} aria-hidden="true" />
            </button>
          </div>}
          {isEditing && <>
          <div className="editor-add-tools">
            <button type="button" onClick={addTextBox}><Plus size={15}/> Text box</button>
            <button type="button" onClick={addAreaBox}><Square size={15}/> Area box</button>
            <button type="button" onClick={addConnector}><Minus size={15}/> Connector line</button>
            <button type="button" onClick={addBoundaryLine}><Route size={15}/> Boundary</button>
          </div>
          {selectedConnector && <div className="connector-tools">
            <p>Drag either end to rotate or resize. Drop it on a text box to attach it. Drag the middle to move the whole line.</p>
            <button type="button" className="label-edit-reset" onClick={deleteConnector}><Trash2 size={15}/> Delete connector</button>
          </div>}
          <div className="editor-files">
            <button type="button" onClick={() => setJsonEditor("notes")}><Pencil size={15}/> Edit notes</button>
            <button type="button" onClick={() => setJsonEditor("vaadMembers")}><Pencil size={15}/> Edit names</button>
          </div>
          <div className="editor-files">
            <button type="button" onClick={() => setJsonEditor("all")}><Braces size={15}/> Advanced JSON</button>
          </div>
          <div className="editor-files">
            <button type="button" onClick={downloadJson}><Download size={15}/> Export JSON</button>
            <button type="button" onClick={() => importInputRef.current?.click()}><Upload size={15}/> Import JSON</button>
            <input ref={importInputRef} type="file" accept=".json,application/json" aria-label="Import JSON file" hidden onChange={event => void importJson(event.currentTarget.files?.[0])}/>
          </div>
          {editorStatus && <p className="editor-status" role="status">{editorStatus}</p>}
          <section ref={markerControlsRef} className="label-edit-card" aria-label="Marker editor">
            <label className="label-edit-select">
              <span>Address marker</span>
              <select value={selectedMarkerId} disabled={!showMarkers || !boundaryMarkers.length}
                onChange={event => selectMarker(event.currentTarget.value)}>
                <option value="">{boundaryMarkers.length ? "Select a marker" : "No markers left"}</option>
                {boundaryMarkers.map(marker => (
                  <option key={marker.id} value={marker.id}>
                    {marker.label}{marker.description && ` — ${marker.description}`}
                  </option>
                ))}
              </select>
            </label>
            {showMarkers && boundaryMarkers.length > 0 && <small>Drag a number or use the arrow keys to move it one pixel at a time. Delete or Backspace removes the highlighted number and its dot.</small>}
            <button type="button" className="label-edit-reset" disabled={!showMarkers || !selectedMarker}
              aria-keyshortcuts="Delete Backspace"
              onClick={deleteSelectedMarker}>
              <Trash2 size={15} aria-hidden="true"/> Delete marker
            </button>
          </section>
          <label className="label-edit-select">
            <span>Map name</span>
            <input aria-label="Map name" type="text" value={config.areaLabel} maxLength={120} onChange={event => {
              const areaLabel = event.currentTarget.value;
              setLoadedConfig(current => ({ ...current, areaLabel }));
              markJsonDirty();
            }}/>
          </label>
          <section className="road-edit-tools" aria-label="Road snapping">
            <label className="snap-toggle"><input type="checkbox" checked={snapEnabled} onChange={event => setSnapEnabled(event.currentTarget.checked)}/><Magnet size={16}/> Snap points on drop</label>
            <label className="label-edit-select"><span>Snap road</span>
              <select value={selectedRoadId} onChange={event => setSelectedRoadId(event.currentTarget.value)}>
                <option value="">Any nearby road</option>
                {roads.map(road => <option key={road.id} value={road.id}>{road.name}{roads.filter(r => r.name === road.name).length > 1 ? ` (${road.id})` : ""}</option>)}
              </select>
            </label>
            <div className="editor-files">
              <button type="button" disabled={!selectedBoundarySegment} onClick={snapPoint}><Magnet size={15}/> Snap point</button>
              <button type="button" disabled={!selectedRoad || !selectedBoundarySegment} onClick={snapLine}><Route size={15}/> Follow road</button>
            </div>
          </section>
          </>}
          {isEditing && <>
          {selectedMapLabel && selectedMapLabelTypography ? (
            <section className="label-edit-card" aria-label="Selected map label editor">
              <label className="label-edit-select">
                <span>Map label</span>
                <select
                  value={selectedMapLabel.id}
                  onChange={(event) => {
                    setSelectedConnectorId("");
                    setSelectedMapLabelId(event.currentTarget.value);
                  }}
                >
                  {editableMapLabels.map((label) => (
                    <option key={label.id} value={label.id}>
                      {label.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="label-edit-select"><span>Text</span>
                <textarea value={selectedMapLabel.label} rows={3} dir="auto" onChange={event => patchLabel({label: event.currentTarget.value})}/>
              </label>
              <div className="label-edit-grid">
                <label>
                  <span>Font size</span>
                  <input
                    type="number"
                    min={4}
                    max={18}
                    step={0.1}
                    value={selectedMapLabelTypography.fontSizePt}
                    onChange={(event) =>
                      updateSelectedMapLabelFontSize(event.currentTarget.value)
                    }
                  />
                  <small>pt</small>
                </label>
                <label>
                  <span>Weight</span>
                  <input
                    type="number"
                    min={300}
                    max={950}
                    step={50}
                    value={selectedMapLabelTypography.fontWeight}
                    onChange={(event) =>
                      updateSelectedMapLabelFontWeight(event.currentTarget.value)
                    }
                  />
                </label>
                <label><span>Width (px)</span>
                  <input type="number" min={20} max={500} key={`${selectedMapLabel.id}-${labelWidth}`}
                    defaultValue={labelWidth}
                    onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
                    onBlur={event => {
                      const input = event.currentTarget;
                      const widthPx = input.value ? clampNumber(input.valueAsNumber, 20, 500) : labelWidth;
                      input.value = String(widthPx);
                      if (widthPx !== labelWidth) patchLabel({ widthPx });
                    }}/>
                </label>
                <label><span>Rotation</span><input type="number" min={-180} max={180} value={selectedMapLabel.rotationDeg ?? 0} onChange={event => patchLabel({rotationDeg: clampNumber(Number(event.currentTarget.value),-180,180)})}/></label>
                <label><span>Text color</span><input type="color" value={selectedMapLabel.color ?? "#1f2937"} onChange={event => patchLabel({color: event.currentTarget.value})}/></label>
                <label><span>Style</span><select value={selectedMapLabel.variant} onChange={event => patchLabel({variant: event.currentTarget.value as MapLabel["variant"]})}>
                  <option value="callout">Box</option><option value="plain">Plain</option><option value="handwritten">Handwritten</option>
                </select></label>
              </div>
              <div className="editor-files">
                <button type="button" disabled={labelWidth <= 20} onClick={() => patchLabel({widthPx: Math.max(20, labelWidth - 10)})}>Narrower text box</button>
                <button type="button" disabled={labelWidth >= 500} onClick={() => patchLabel({widthPx: Math.min(500, labelWidth + 10)})}>Wider text box</button>
              </div>
              <button type="button" className="label-edit-reset" onClick={() => replaceLabels(editableMapLabels.filter(l => l.id !== selectedMapLabel.id))}><Trash2 size={15}/> Delete text box</button>
              <button
                type="button"
                className="label-edit-reset"
                onClick={resetSelectedMapLabelTypography}
              >
                <RotateCcw size={15} aria-hidden="true" />
                Reset selected label text
              </button>
            </section>
          ) : null}
          <section className="area-edit-tools" aria-label="Area boxes">
            <label className="label-edit-select"><span>Area box</span>
              <select value={selectedShapeId} onChange={event => setSelectedShapeId(event.currentTarget.value)}><option value="">Select area</option>{editableMapShapes.map(s => <option value={s.id} key={s.id}>{s.label}</option>)}</select>
            </label>
            {selectedShape && <>
              <label className="label-edit-select"><span>Area name</span><input value={selectedShape.label} onChange={event => {const label=event.currentTarget.value; setEditableMapShapes(current => current.map(s => s.id === selectedShape.id ? {...s,label} : s)); markJsonDirty();}}/></label>
              <div className="editor-files">
                <button type="button" onClick={() => resizeAreaWidth(1 / 1.2)}>Narrower area box</button>
                <button type="button" onClick={() => resizeAreaWidth(1.2)}>Wider area box</button>
              </div>
              <button type="button" className="label-edit-reset" onClick={() => {setEditableMapShapes(current => current.filter(s => s.id !== selectedShape.id)); setSelectedShapeId(""); markJsonDirty();}}><Trash2 size={15}/> Delete area box</button>
            </>}
          </section>
          {selectedBoundarySegment ? (
            <section className="boundary-edit-card" aria-label="Selected boundary editor">
              <label className="label-edit-select">
                <span>Boundary line</span>
                <select
                  value={selectedBoundarySegment.id}
                  onChange={(event) =>
                    selectBoundaryLine(event.currentTarget.value)
                  }
                >
                  {editableBoundarySegments.map((segment) => (
                    <option key={segment.id} value={segment.id}>
                      {segment.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="label-edit-reset" onClick={() => mapRef.current?.fitBounds(L.latLngBounds(selectedBoundarySegment.points).pad(0.25), {maxZoom:18,padding:[50,50]})}><Crosshair size={15}/> Focus selected line</button>
              <label className="label-edit-select">
                <span>Boundary type</span>
                <select
                  value={selectedBoundarySegment.kind}
                  onChange={(event) =>
                    updateSelectedBoundaryKind(
                      event.currentTarget.value as BoundaryKind,
                    )
                  }
                >
                  {(Object.entries(boundaryStyles) as [
                    BoundaryKind,
                    typeof boundaryStyles[BoundaryKind],
                  ][]).map(([kind, style]) => (
                    <option key={kind} value={kind}>
                      {style.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="boundary-point-tools">
                <label className="label-edit-select"><span>Point number</span><input type="number" min={1} max={selectedBoundaryPointCount} value={selectedBoundaryPointIndex + 1} onChange={event => {
                  setClickedBoundaryPoint(null);
                  setSelectedBoundaryPointIndex(Math.round(clampNumber(Number(event.currentTarget.value) - 1, 0, selectedBoundaryPointCount - 1)));
                }}/></label>
                <span>
                  Point{" "}
                  {selectedBoundaryPointCount > 0
                    ? selectedBoundaryPointIndex + 1
                    : 0}{" "}
                  of {selectedBoundaryPointCount}
                </span>
                <div className="boundary-point-actions">
                  <button type="button" onClick={addBoundaryPoint}>
                    <Plus size={15} aria-hidden="true" />
                    Add point
                  </button>
                  <button
                    type="button"
                    aria-keyshortcuts="Delete Backspace"
                    title={isTwoPointLine ? "Removing either endpoint requires deleting this line" : "Remove point (Delete after selecting a handle)"}
                    disabled={!showBoundary || (isTwoPointLine && isLastLine)}
                    onClick={requestPointRemoval}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    Remove point
                  </button>
                </div>
                {isTwoPointLine && (
                  <small className="boundary-edit-hint">
                    {isLastLine
                      ? "The last boundary line needs two points. Move an endpoint or add another line first."
                      : "Only two points remain. Removing either one will ask you to delete this line."}
                  </small>
                )}
              </div>
              <div className="editor-files">
                <button type="button" disabled={selectedBoundaryPointIndex < 1 || selectedBoundaryPointIndex >= selectedBoundaryPointCount - 1} onClick={splitLine}><Route size={15}/> Split at point</button>
                <button type="button" disabled={!showBoundary || editableBoundarySegments.length <= 1} onClick={deleteSelectedBoundary}><Trash2 size={15}/> Delete line</button>
              </div>
              <button
                type="button"
                className="label-edit-reset"
                onClick={resetBoundarySegments}
              >
                <RotateCcw size={15} aria-hidden="true" />
                Reset boundary lines
              </button>
            </section>
          ) : null}
          </>}
          {isEditing && <div className="print-preview-actions">
            {!isPrintPreview && <button
              type="button"
              className="secondary-action"
              onClick={resetPrintZoom}
            >
              <RotateCcw size={16} aria-hidden="true" />
              Reset zoom
            </button>}
            <button
              type="button"
              className="secondary-action"
              onClick={() => replaceLabels(structuredClone(config.mapLabels))}
            >
              <RotateCcw size={16} aria-hidden="true" />
              Reset cards
            </button>
            <button
              type="button"
              className="secondary-action full-action"
              onClick={copyUpdatedJson}
            >
              {jsonCopyStatus === "Copied" ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {jsonCopyStatus}
            </button>
            {jsonOutput ? (
              <label className="json-output-field">
                Updated JSON
                <textarea
                  readOnly
                  value={jsonOutput}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            ) : null}
            {!isPrintPreview && <><button type="button" className="secondary-action" onClick={() => setIsEditMode(false)}>
              <X size={16} aria-hidden="true" />
              Close
            </button>
            <button type="button" className="primary-action" onClick={openPrintPreview}>
              <Printer size={16} aria-hidden="true" />
              Print preview
            </button></>}
          </div>}
        </aside>
      ) : null}
      {isEditing && jsonEditor && <JsonEditor json={draftJson} local={local} field={jsonEditor}
        onCancel={() => setJsonEditor(null)}
        onSave={next => {
          const message = local ? "Changes applied." : "Draft updated. Review the map before publishing.";
          if (jsonEditor === "all") applyConfig(next, message);
          else {
            setLoadedConfig(current => ({ ...current, [jsonEditor]: next[jsonEditor] }));
            markJsonDirty();
            setEditorStatus(message);
          }
          setJsonEditor(null);
        }}/>}
    </>
  );
}

export default App;
