"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useTranslation } from "@/components/I18nProvider";
import { api, describeApiError } from "@/lib/api";

type Shift = { id: number; userName: string; openedAt: string };
type ClosedShift = Shift & { closingCounted: number; expectedCash: number; variance: number };
const shiftKey = ["current-shift"];
const denominations = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5];

export function CashShiftControl({ shopName, symbol, currency }: { shopName: string; symbol: string; currency: string }) {
  const { language } = useTranslation();
  const es = language === "es";
  const queryClient = useQueryClient();
  const [action, setAction] = useState<"open" | "close" | "IN" | "OUT" | null>(null);
  const [closed, setClosed] = useState<ClosedShift | null>(null);
  const [counts, setCounts] = useState<Record<number, number>>({});
  const shift = useQuery({ queryKey: shiftKey, queryFn: () => api.get<Shift | null>("/shifts/current") });
  const save = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) => api.post<ClosedShift>(path, body),
    onSuccess: (result, request) => {
      if (request.path === "/shifts/close") setClosed(result);
      setAction(null);
      setCounts({});
      return queryClient.invalidateQueries({ queryKey: shiftKey });
    },
  });
  const countTotal = denominations.reduce((sum, value) => sum + value * (counts[value] || 0), 0);
  const cash = (amount: number) => `${symbol} ${amount.toFixed(2)}`;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = Number(form.get("amount") ?? 0);
    const note = String(form.get("note") || "");
    if (action === "open") save.mutate({ path: "/shifts/open", body: { openingFloat: amount } });
    else if (action === "close") save.mutate({
      path: "/shifts/close",
      body: { closingCounted: currency === "MXN" ? countTotal : amount },
    });
    else if (action) save.mutate({ path: "/shifts/movement", body: { type: action, amount, note } });
  }

  const title = action === "open" ? (es ? "Abrir caja" : "Open register")
    : action === "close" ? (es ? "Cierre ciego" : "Blind close")
    : action === "IN" ? (es ? "Entrada de efectivo" : "Cash in") : (es ? "Salida de efectivo" : "Cash out");
  const close = () => { setAction(null); setCounts({}); save.reset(); };
  const summary = closed
    ? [shopName, `${es ? "Corte de caja" : "Cash close"} #${closed.id} · ${closed.userName}`,
      `${es ? "Contado" : "Counted"} ${cash(closed.closingCounted)}`,
      `${es ? "Esperado" : "Expected"} ${cash(closed.expectedCash)}`,
      `${es ? "Diferencia" : "Difference"} ${cash(closed.variance)}`].join("\n")
    : "";

  return (
    <>
      {shift.data ? (
        <>
          <Button className="min-h-12" variant="secondary" onClick={() => setAction("IN")}>{es ? "Entrada" : "Cash in"}</Button>
          <Button className="min-h-12" variant="secondary" onClick={() => setAction("OUT")}>{es ? "Salida" : "Cash out"}</Button>
          <Button className="min-h-12" variant="secondary" onClick={() => setAction("close")}>{es ? "Cerrar caja" : "Close register"}</Button>
        </>
      ) : (
        <Button className="min-h-12" variant="secondary" disabled={shift.isPending} onClick={() => setAction("open")}>
          {es ? "Abrir caja" : "Open register"}
        </Button>
      )}
      {action && (
        <Modal title={title} onClose={close} size="sm">
          <form onSubmit={submit} className="grid gap-4">
            {action === "close" && currency === "MXN" ? (
              <>
                <div className="grid grid-cols-3 gap-3">
                  {denominations.map((value) => (
                    <Field
                      key={value} label={cash(value)} type="number" inputMode="numeric" min="0" step="1" max="10000"
                      value={counts[value] || ""}
                      onChange={(event) => setCounts({ ...counts, [value]: event.target.valueAsNumber || 0 })}
                    />
                  ))}
                </div>
                <p className="font-semibold">{es ? "Efectivo contado" : "Cash counted"} · {cash(countTotal)}</p>
              </>
            ) : (
              <Field name="amount" label={es ? "Importe" : "Amount"} type="number" inputMode="decimal" min={action === "IN" || action === "OUT" ? 0.01 : 0} step="0.01" required />
            )}
            {(action === "IN" || action === "OUT") && <Field name="note" label={es ? "Motivo" : "Reason"} maxLength={200} required />}
            {save.isError && <p role="alert" className="text-sm text-danger">{describeApiError(save.error)}</p>}
            <Button type="submit" className="min-h-12" disabled={save.isPending}>{title}</Button>
          </form>
        </Modal>
      )}
      {closed && (
        <Modal title={es ? "Caja cerrada" : "Register closed"} onClose={() => setClosed(null)} size="sm">
          <p className="whitespace-pre-line text-sm">{summary}</p>
          <a className="mt-4 inline-flex min-h-12 items-center rounded-lg bg-brand px-4 font-semibold text-brand-foreground"
            href={`https://wa.me/?text=${encodeURIComponent(summary)}`} target="_blank" rel="noopener noreferrer">
            {es ? "Enviar resumen por WhatsApp" : "Share summary via WhatsApp"}
          </a>
        </Modal>
      )}
    </>
  );
}
