"use client";

import { useEffect, useState } from "react";
import { CreditCard, Loader2, XCircle, Keyboard } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { api, ApiError } from "@/lib/api";
import type { Invoice } from "@/lib/types";
import { formatMoney } from "@/lib/format";

interface PointOrderStatusResponse {
  status: "pending" | "completed" | "cancelled";
  orderStatus?: string;
  invoice?: Invoice;
}

export function PointSmartModal({
  open,
  saleId,
  orderId,
  invoiceNumber,
  amount,
  currencySymbol,
  onPaid,
  onCancelled,
  onFallbackManual,
}: {
  open: boolean;
  saleId: number;
  orderId: string;
  invoiceNumber: string;
  amount: number;
  currencySymbol: string;
  onPaid: (invoice: Invoice) => void;
  onCancelled: (reason?: string) => void;
  onFallbackManual: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setElapsedSec(0);
    setErrorMsg(null);
    const tick = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(tick);
  }, [open, orderId]);

  useEffect(() => {
    if (!open || !orderId || !saleId) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await api.get<PointOrderStatusResponse>(
          `/mercadopago/point-order/${encodeURIComponent(orderId)}/status?saleId=${saleId}`
        );
        if (!active) return;
        if (res.status === "completed" && res.invoice) {
          onPaid(res.invoice);
        } else if (res.status === "cancelled") {
          onCancelled("El cobro fue cancelado en la terminal Point Smart 2.");
        }
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof ApiError ? err.message : "Error de conexión con terminal");
      }
    };

    const interval = setInterval(poll, 2000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [open, orderId, saleId, onPaid, onCancelled]);

  if (!open) return null;

  async function requestCancellation(manual: boolean) {
    setCancelling(true);
    try {
      const result = await api.delete<{ cancelled: boolean; invoice?: Invoice }>(
        `/mercadopago/point-order/${encodeURIComponent(orderId)}?saleId=${saleId}`
      );
      if (result.invoice?.status === "completed") {
        onPaid(result.invoice);
      } else if (result.cancelled) {
        if (manual) onFallbackManual();
        else onCancelled("Cobro cancelado en terminal.");
      } else {
        setErrorMsg("La terminal aún no confirma la cancelación.");
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "No se pudo cancelar la orden en la terminal.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="point-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-xl">
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand/10 text-brand">
            <CreditCard className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 id="point-modal-title" className="text-lg font-semibold text-foreground">
            Esperando pago en Point Smart 2...
          </h2>
          <p className="mt-1 text-sm text-foreground/60">
            Solicita al cliente acercar, insertar o deslizar su tarjeta en la terminal.
          </p>

          <div className="mt-5 w-full rounded-xl bg-surface-muted px-4 py-4">
            <div className="text-xs font-medium uppercase tracking-wide text-foreground/50">
              Total a cobrar · {invoiceNumber}
            </div>
            <div className="mt-1 text-3xl font-semibold text-foreground tabular-nums">
              {formatMoney(amount, currencySymbol)}
            </div>
            <div className="mt-2 flex items-center justify-center gap-2 text-xs text-foreground/60 tabular-nums">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" aria-hidden="true" />
              <span>Esperando confirmación ({elapsedSec}s)</span>
            </div>
          </div>

          {errorMsg && (
            <p className="mt-3 w-full rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
              {errorMsg}
            </p>
          )}

          <div className="mt-5 flex w-full flex-col gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => requestCancellation(false)}
              disabled={cancelling}
              className="w-full justify-center"
            >
              <XCircle className="h-4 w-4 text-danger" aria-hidden="true" />
              {cancelling ? "Cancelando…" : "Cancelar en terminal"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => requestCancellation(true)}
              disabled={cancelling}
              className="w-full justify-center text-xs"
            >
              <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
              Registro manual de tarjeta (respaldo)
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
