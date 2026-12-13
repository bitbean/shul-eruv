import L from "leaflet";
import type { MapLabel } from "./mapData";

export function addLabelResizeHandles(
  icon: HTMLElement,
  label: MapLabel,
  width: number,
  start: () => void,
  finish: (width: number, offset: L.Point) => void,
) {
  const box = icon.querySelector<HTMLElement>(".map-label-box")!;
  const angle = (label.rotationDeg ?? 0) * Math.PI / 180;
  const axis = L.point(Math.cos(angle), Math.sin(angle));
  const initialMargin = label.rotationDeg ? 0 : -width / 2;

  for (const side of ["left", "right"] as const) {
    const handle = L.DomUtil.create("span", `label-resize-handle label-resize-${side}`, box);
    handle.title = "Drag to resize text box";
    handle.style.cursor = Math.abs(axis.y) > Math.abs(axis.x) ? "ns-resize" : "ew-resize";
    L.DomEvent.disableClickPropagation(handle);
    handle.onpointerdown = down => {
      if (!down.isPrimary || down.button !== 0) return;
      down.preventDefault();
      down.stopPropagation();
      handle.setPointerCapture(down.pointerId);
      start();
      let nextWidth = width;
      let offset = L.point(0, 0);

      handle.onpointermove = move => {
        if (move.pointerId !== down.pointerId) return;
        const distance = (move.clientX - down.clientX) * axis.x + (move.clientY - down.clientY) * axis.y;
        nextWidth = Math.max(20, Math.min(500, Math.round(width + (side === "left" ? -distance : distance))));
        // Keep the opposite edge fixed. Rotated labels use a left anchor, others a center anchor.
        const shift = side === "left" ? width - nextWidth : 0;
        offset = axis.multiplyBy(label.rotationDeg ? shift : shift + (nextWidth - width) / 2);
        icon.style.width = `${nextWidth}px`;
        icon.style.marginLeft = `${initialMargin + shift * axis.x}px`;
        icon.style.marginTop = `${shift * axis.y}px`;
      };

      handle.onpointerup = handle.onlostpointercapture = event => {
        if (event.pointerId !== down.pointerId) return;
        handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = null;
        if (event.type === "pointerup") {
          finish(nextWidth, offset);
        } else {
          icon.style.width = `${width}px`;
          icon.style.marginLeft = `${initialMargin}px`;
          icon.style.marginTop = "0";
          finish(width, L.point(0, 0));
        }
      };
    };
  }
}
