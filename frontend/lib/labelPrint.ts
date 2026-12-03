// Prints adhesive-ready product barcode/QR labels via a hidden same-page iframe
// (mirroring lib/print.ts so the cashier never loses their screen or triggers a
// blank popup tab). Embeds the rendered canvas PNG directly so labels print
// offline identically to what appears on screen.

let labelFrame: HTMLIFrameElement | null = null;

function getLabelFrame(): HTMLIFrameElement {
  if (labelFrame) return labelFrame;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.top = "-10000px";
  frame.style.left = "-10000px";
  frame.style.width = "820px";
  frame.style.height = "1000px";
  frame.style.border = "none";
  document.body.appendChild(frame);
  labelFrame = frame;
  return frame;
}

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface LabelPrintOptions {
  shopName?: string;
  productName: string;
  priceText: string;
  barcodeDataUrl: string;
  copies: number;
  layout: "sheet" | "thermal";
}

export function buildLabelPrintHtml({
  shopName,
  productName,
  priceText,
  barcodeDataUrl,
  copies,
  layout,
}: LabelPrintOptions): string {
  const safeCopies = Math.max(1, Math.min(Math.round(copies) || 1, 100));
  const shopHtml = shopName ? `<div class="shop">${esc(shopName)}</div>` : "";
  const cards = Array.from(
    { length: safeCopies },
    () => `
      <div class="label">
        ${shopHtml}
        <div class="name">${esc(productName)}</div>
        <div class="code"><img src="${barcodeDataUrl}" alt="" /></div>
        <div class="price">${esc(priceText)}</div>
      </div>
    `
  ).join("");

  const isThermal = layout === "thermal";
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>${esc(productName)}</title>
<style>
  @page {
    size: ${isThermal ? "50mm 30mm" : "auto"};
    margin: ${isThermal ? "1.5mm" : "8mm"};
  }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    color: #111;
    background: #fff;
  }
  .grid {
    ${
      isThermal
        ? "display: block;"
        : "display: grid; grid-template-columns: repeat(3, 1fr); gap: 5mm;"
    }
  }
  .label {
    ${
      isThermal
        ? "width: 47mm; height: 27mm; padding: 1mm 1.5mm; page-break-after: always; break-after: page;"
        : "border: 1px dashed #cbd5e1; border-radius: 3mm; padding: 3mm 2.5mm; min-height: 36mm; break-inside: avoid; page-break-inside: avoid;"
    }
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    text-align: center;
    background: #fff;
  }
  .label:last-child { page-break-after: auto; break-after: auto; }
  .shop {
    font-size: ${isThermal ? "7pt" : "7.5pt"};
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #176c45;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name {
    font-size: ${isThermal ? "8pt" : "9.5pt"};
    font-weight: 700;
    line-height: 1.15;
    max-width: 100%;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .code {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    margin: 1mm 0;
  }
  .code img {
    max-width: 100%;
    max-height: ${isThermal ? "12mm" : "18mm"};
    height: auto;
    object-fit: contain;
  }
  .price {
    font-size: ${isThermal ? "9.5pt" : "11pt"};
    font-weight: 800;
    letter-spacing: -0.01em;
  }
</style>
</head>
<body>
  <div class="grid">${cards}</div>
</body>
</html>`;
}

export function openLabelPrint(options: LabelPrintOptions) {
  const frame = getLabelFrame();
  const doc = frame.contentDocument;
  if (!doc) return;
  doc.open();
  doc.write(buildLabelPrintHtml(options));
  doc.close();

  const trigger = () => {
    const win = frame.contentWindow;
    if (!win) return;
    try {
      win.focus();
      win.print();
    } catch {}
  };

  setTimeout(trigger, 60);
}
