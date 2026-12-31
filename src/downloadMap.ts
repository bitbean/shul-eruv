import { domToBlob } from "modern-screenshot";
import { PageSizes, PDFDocument } from "pdf-lib";

export async function downloadMap(sheet: HTMLElement) {
  const snapshot = await domToBlob(sheet, {
    scale: 3,
    type: "image/jpeg",
    quality: 0.98,
    font: false,
    style: { margin: "0", boxShadow: "none" },
  });
  const pdf = await PDFDocument.create();
  const page = pdf.addPage(PageSizes.Letter);
  const image = await pdf.embedJpg(await snapshot.arrayBuffer());
  const margin = 18; // Match the quarter-inch print margins in PDF points.
  page.drawImage(image, {
    x: margin, y: margin,
    width: page.getWidth() - margin * 2,
    height: page.getHeight() - margin * 2,
  });

  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" }));
  link.download = "brookwood-eruv-map.pdf";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
