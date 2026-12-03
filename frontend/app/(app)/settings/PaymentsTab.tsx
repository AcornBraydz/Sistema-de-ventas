"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { Toggle } from "@/components/ui/Toggle";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { useTranslation } from "@/components/I18nProvider";
import { dateLocale } from "@/lib/i18n";
import { api, describeApiError } from "@/lib/api";
import { useCurrencies } from "@/hooks/useShopSettings";
import type { ShopSettings } from "@/lib/types";
import { useSaver } from "./useSaver";
import { queryKeys } from "@/lib/queryKeys";

export function PaymentsTab({ settings }: { settings: ShopSettings }) {
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <MercadoPagoCard />
      <UpiCard settings={settings} />
      <TerminalCard />
      <FxCard base={settings.currencyCode} />
    </div>
  );
}

function MercadoPagoCard() {
  const { show } = useToast();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["mercadopago-settings"],
    queryFn: () =>
      api.get<{
        configured: boolean;
        hasDbToken: boolean;
        hasEnvToken: boolean;
        webhookConfigured: boolean;
        hasDbWebhookSecret: boolean;
        hasEnvWebhookSecret: boolean;
        mpDeviceId: string;
      }>("/mercadopago/settings"),
  });
  const [accessToken, setAccessToken] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [devices, setDevices] = useState<{ id: string; operating_mode?: string }[] | null>(null);
  const [testingPrint, setTestingPrint] = useState(false);

  const effectiveDeviceId = deviceId ?? data?.mpDeviceId ?? "";

  const saveMp = useMutation({
    mutationFn: () =>
      api.put("/mercadopago/settings", {
        ...(accessToken.trim() ? { mpAccessToken: accessToken.trim() } : {}),
        ...(webhookSecret.trim() ? { mpWebhookSecret: webhookSecret.trim() } : {}),
        mpDeviceId: effectiveDeviceId.trim() || null,
      }),
    onSuccess: () => {
      show("Configuración de Point Smart 2 guardada", "success");
      setAccessToken("");
      setWebhookSecret("");
      qc.invalidateQueries({ queryKey: ["mercadopago-settings"] });
      qc.invalidateQueries({ queryKey: queryKeys.shopSettings });
    },
    onError: (e) => show(describeApiError(e, "No se pudo guardar Mercado Pago"), "error"),
  });

  const loadDevices = useMutation({
    mutationFn: () => api.get<{ devices: { id: string; operating_mode?: string }[] }>("/mercadopago/devices"),
    onSuccess: (res) => {
      setDevices(res.devices || []);
      if (!res.devices?.length) show("No se encontraron terminales Point vinculadas a esta cuenta", "info");
    },
    onError: (e) => show(describeApiError(e, "No se pudieron listar terminales Point"), "error"),
  });

  async function testPrint() {
    setTestingPrint(true);
    try {
      const res = await api.post<{ printed: boolean; reason?: string }>("/mercadopago/test-print", {
        deviceId: effectiveDeviceId.trim() || undefined,
        appUrl: typeof window !== "undefined" ? window.location.origin : "",
      });
      if (res.printed) show("Ticket de prueba enviado a Point Smart 2", "success");
      else show(res.reason || "No se pudo imprimir en la terminal", "error");
    } catch (e) {
      show(describeApiError(e, "Error al imprimir ticket de prueba"), "error");
    } finally {
      setTestingPrint(false);
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Mercado Pago Point Smart 2 (Modo PDV)</h2>
          <p className="text-xs text-foreground-muted">
            Cobro con tarjeta e impresión térmica 58mm con QR de facturación automática.
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${data?.configured ? "bg-success-soft text-success" : "bg-surface-muted text-foreground-muted"}`}>
          {data?.configured ? "Conectado" : "Sin Access Token"}
        </span>
      </div>

      <Field
        label="Access Token de Mercado Pago (servidor)"
        type="password"
        autoComplete="off"
        placeholder={data?.configured ? "•••••••••••• (ya configurado)" : "APP_USR-..."}
        value={accessToken}
        onChange={(e) => setAccessToken(e.target.value)}
      />
      <Field
        label="Webhook Secret (x-signature)"
        type="password"
        autoComplete="off"
        placeholder={data?.webhookConfigured ? "•••••••••••• (ya configurado)" : "Secret de notificación webhook"}
        value={webhookSecret}
        onChange={(e) => setWebhookSecret(e.target.value)}
      />
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field
            label="ID de terminal Point Smart 2 por defecto (mp_device_id)"
            placeholder="PAX_A910__SMARTPOS123456"
            value={effectiveDeviceId}
            onChange={(e) => setDeviceId(e.target.value)}
          />
        </div>
        <Button type="button" variant="secondary" onClick={() => loadDevices.mutate()} disabled={loadDevices.isPending}>
          {loadDevices.isPending ? "Buscando…" : "Buscar terminales"}
        </Button>
      </div>

      {devices && devices.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {devices.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDeviceId(d.id)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-mono ${effectiveDeviceId === d.id ? "border-brand bg-brand/10 text-brand" : "border-border text-foreground/70"}`}
            >
              {d.id} {d.operating_mode ? `(${d.operating_mode})` : ""}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => saveMp.mutate()} disabled={saveMp.isPending}>
          {saveMp.isPending ? "Guardando…" : "Guardar Point Smart 2"}
        </Button>
        <Button type="button" variant="secondary" onClick={testPrint} disabled={testingPrint || !effectiveDeviceId.trim()}>
          {testingPrint ? "Imprimiendo…" : "Imprimir ticket de prueba"}
        </Button>
      </div>
    </Card>
  );
}

function UpiCard({ settings }: { settings: ShopSettings }) {
  const save = useSaver();
  const { t } = useTranslation();
  const [upi, setUpi] = useState(settings.upiId ?? "");
  const [drawer, setDrawer] = useState(settings.cashDrawer);
  return (
    <Card className="flex flex-col gap-4 p-6">
      <h2 className="text-base font-semibold">{t("settings.payments.upiTitle")}</h2>
      <Field label={t("settings.payments.upiId")} placeholder="012180001234567890" value={upi} onChange={(e) => setUpi(e.target.value.trim())} />
      <p className="-mt-2 text-xs text-foreground-muted">{t("settings.payments.upiHint")}</p>
      <Toggle label={t("settings.payments.drawerLabel")} description={t("settings.payments.drawerDesc")} checked={drawer} onChange={setDrawer} />
      <div><Button onClick={() => save({ upiId: upi, cashDrawer: drawer })}>{t("settings.payments.save")}</Button></div>
    </Card>
  );
}

function TerminalCard() {
  const { show } = useToast();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { withPasswordConfirm } = usePasswordConfirm();
  const { data } = useQuery({ queryKey: ["terminal-config"], queryFn: () => api.get<{ provider: string; configured: boolean; readerId: string; deviceId: string; sandbox: boolean }>("/payments/terminal-config") });
  const [provider, setProvider] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [readerId, setReaderId] = useState<string | null>(null);
  const [sandbox, setSandbox] = useState<boolean | null>(null);
  const p = provider ?? data?.provider ?? "none";
  const rid = readerId ?? (p === "square" ? data?.deviceId : data?.readerId) ?? "";

  const saveCfg = useMutation({
    mutationFn: () => withPasswordConfirm(t("settings.payments.confirmSaveTerminal"), (confirmPassword) =>
      api.put("/payments/terminal-config", { provider: p, ...(secret ? { secret } : {}), ...(p === "stripe" ? { readerId: rid } : {}), ...(p === "square" ? { deviceId: rid, sandbox: sandbox ?? data?.sandbox ?? false } : {}), confirmPassword })),
    onSuccess: (r) => { if (r) { show(t("settings.payments.saved"), "success"); setSecret(""); qc.invalidateQueries({ queryKey: ["terminal-config"] }); qc.invalidateQueries({ queryKey: queryKeys.shopSettings }); } },
    onError: (e) => show(describeApiError(e, t("settings.payments.saveFailed")), "error"),
  });

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h2 className="text-base font-semibold">{t("settings.payments.terminalTitle")}</h2>
      <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">{t("settings.payments.terminalExperimental")}</p>
      <Select label={t("settings.payments.provider")} value={p} onChange={(e) => setProvider(e.target.value)} options={[{ value: "none", label: t("settings.payments.providerNone") }, { value: "stripe", label: "Stripe Terminal" }, { value: "square", label: "Square Terminal" }]} />
      {p !== "none" && (
        <>
          <Field label={p === "stripe" ? t("settings.payments.stripeSecret") : t("settings.payments.squareToken")} type="password" autoComplete="off" placeholder={data?.configured ? t("settings.payments.storedPlaceholder") : ""} value={secret} onChange={(e) => setSecret(e.target.value)} />
          <Field label={p === "stripe" ? t("settings.payments.readerId") : t("settings.payments.deviceId")} value={rid} onChange={(e) => setReaderId(e.target.value)} />
          {p === "square" && <Toggle label={t("settings.payments.sandbox")} checked={sandbox ?? data?.sandbox ?? false} onChange={setSandbox} />}
        </>
      )}
      <div><Button onClick={() => saveCfg.mutate()} disabled={saveCfg.isPending}>{t("settings.payments.saveTerminal")}</Button></div>
    </Card>
  );
}

function FxCard({ base }: { base: string }) {
  const { show } = useToast();
  const { t, language } = useTranslation();
  const qc = useQueryClient();
  const { withPasswordConfirm } = usePasswordConfirm();
  const { data: currencies } = useCurrencies();
  const { data: fx } = useQuery({ queryKey: queryKeys.fx, queryFn: () => api.get<{ base: string; rates: Record<string, number>; updatedAt: string | null }>("/payments/fx") });
  const [rates, setRates] = useState<Record<string, string> | null>(null);
  const [add, setAdd] = useState("USD");
  const cur = rates ?? Object.fromEntries(Object.entries(fx?.rates ?? {}).map(([k, v]) => [k, String(v)]));

  const saveRates = useMutation({
    mutationFn: () => withPasswordConfirm(t("settings.payments.confirmSaveRates"), (confirmPassword) => api.put("/payments/fx", { rates: Object.fromEntries(Object.entries(cur).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)])), confirmPassword })),
    onSuccess: (r) => { if (!r) return; show(t("settings.payments.ratesSaved"), "success"); setRates(null); qc.invalidateQueries({ queryKey: queryKeys.fx }); },
    onError: (e) => show(describeApiError(e, t("settings.payments.saveFailed")), "error"),
  });
  const refresh = useMutation({
    mutationFn: () => api.post("/payments/fx/refresh"),
    onSuccess: () => { show(t("settings.payments.ratesFetched"), "success"); setRates(null); qc.invalidateQueries({ queryKey: queryKeys.fx }); },
    onError: (e) => show(describeApiError(e, t("settings.payments.ratesFetchFailed")), "error"),
  });

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h2 className="text-base font-semibold">{t("settings.payments.fxTitle")}</h2>
      <p className="text-sm text-foreground-muted">{t("settings.payments.fxDesc1")}<b>{base}</b>{t("settings.payments.fxDesc2")}</p>
      <div className="flex flex-col gap-2">
        {Object.entries(cur).map(([code, v]) => (
          <div key={code} className="flex items-center gap-2 text-sm">
            <span className="w-14 font-medium">1 {code} =</span>
            <input aria-label={t("settings.payments.rateAria", { code })} type="number" min={0} step="0.0001" value={v} onChange={(e) => setRates({ ...cur, [code]: e.target.value })} className="tabular w-32 rounded-lg border border-border bg-surface px-2 py-1.5" />
            <span className="text-foreground-muted">{base}</span>
            <Button variant="ghost" onClick={() => { const n = { ...cur }; delete n[code]; setRates(n); }}>{t("settings.payments.remove")}</Button>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <select aria-label={t("settings.payments.currencyToAdd")} value={add} onChange={(e) => setAdd(e.target.value)} className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm">
            {Object.keys(currencies ?? {}).filter((c) => c !== base && !(c in cur)).map((c) => <option key={c}>{c}</option>)}
          </select>
          <Button variant="secondary" onClick={() => setRates({ ...cur, [add]: "1" })}>{t("settings.payments.addCurrency")}</Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => saveRates.mutate()} disabled={saveRates.isPending}>{t("settings.payments.saveRates")}</Button>
        <Button variant="secondary" onClick={() => refresh.mutate()} disabled={refresh.isPending}><RefreshCw className="h-4 w-4" aria-hidden="true" /> {t("settings.payments.fetchRates")}</Button>
        {fx?.updatedAt && <span className="text-xs text-foreground-muted">{t("settings.payments.updated", { time: new Date(fx.updatedAt).toLocaleString(dateLocale(language)) })}</span>}
      </div>
    </Card>
  );
}
