"use client";

import { useRef, useState } from "react";
import { Printer, Tag, X } from "lucide-react";
import { BarcodeDownloadPanel } from "@/components/BarcodeDownloadPanel";
import { Button } from "@/components/ui/Button";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useTranslation } from "@/components/I18nProvider";
import { currencySymbolOf, formatMoney } from "@/lib/format";
import { openLabelPrint } from "@/lib/labelPrint";
import { effectivePrice } from "@/lib/quote";
import type { Product } from "@/lib/types";

const COPY_PRESETS = [1, 6, 12, 24] as const;

export function BarcodeLabelModal({ product, onClose }: { product: Product; onClose: () => void }) {
  const { t } = useTranslation();
  const { data: shop } = useShopSettings();
  const panelRef = useRef<HTMLDivElement>(null);
  const [copies, setCopies] = useState(12);
  const [layout, setLayout] = useState<"sheet" | "thermal">("sheet");

  const sym = currencySymbolOf(shop);
  const priceText = formatMoney(effectivePrice(product), sym);

  function handlePrint() {
    const canvas = panelRef.current?.querySelector("canvas");
    if (!canvas) return;
    openLabelPrint({
      shopName: shop?.shopName,
      productName: product.name,
      priceText,
      barcodeDataUrl: canvas.toDataURL("image/png"),
      copies,
      layout,
    });
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="barcode-modal-title"
        className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-xl bg-surface p-6 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="barcode-modal-title" className="text-lg font-semibold text-foreground">
            {t("barcodeLabel.title")}
          </h2>
          <button type="button" aria-label={t("common.closeDialog")} onClick={onClose} className="text-foreground/40 hover:text-foreground">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mb-4 flex items-baseline justify-between gap-3 rounded-lg border border-border-subtle bg-surface-muted/50 px-3 py-2">
          <p className="font-medium text-foreground">{product.name}</p>
          <span className="tabular shrink-0 text-sm font-semibold text-brand">{priceText}</span>
        </div>

        <div ref={panelRef}>
          <BarcodeDownloadPanel value={product.barcode} />
        </div>

        <div className="mt-5 flex flex-col gap-3 border-t border-border-subtle pt-4">
          <p className="text-sm font-semibold text-foreground">{t("barcodeLabel.printSection")}</p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setLayout("sheet")}
              className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                layout === "sheet" ? "border-brand bg-brand-soft text-brand" : "border-border text-foreground/70 hover:bg-surface-muted"
              }`}
            >
              {t("barcodeLabel.layoutSheet")}
            </button>
            <button
              type="button"
              onClick={() => setLayout("thermal")}
              className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                layout === "thermal" ? "border-brand bg-brand-soft text-brand" : "border-border text-foreground/70 hover:bg-surface-muted"
              }`}
            >
              {t("barcodeLabel.layoutThermal")}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground/70">{t("barcodeLabel.copies")}</span>
            <div className="flex items-center gap-1.5">
              {COPY_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCopies(n)}
                  className={`rounded-md border px-2 py-1 text-xs font-medium ${
                    copies === n ? "border-brand bg-brand text-brand-foreground" : "border-border text-foreground/70 hover:bg-surface-muted"
                  }`}
                >
                  {n}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={100}
                aria-label={t("barcodeLabel.copies")}
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                className="tabular w-16 rounded-md border border-border bg-surface px-2 py-1 text-center text-xs"
              />
            </div>
          </div>

          <Button type="button" onClick={handlePrint} className="w-full">
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t("barcodeLabel.printBtn", { count: copies })}
          </Button>

          <a
            href={`/api/print/label/${product.id}?language=zpl&copies=${copies}`}
            download
            className="inline-flex items-center justify-center gap-1.5 text-xs text-foreground-muted hover:text-brand hover:underline"
          >
            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            {t("barcodeLabel.downloadZpl")}
          </a>
        </div>
      </div>
    </div>
  );
}
