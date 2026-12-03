"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, FileCheck2, KeyRound, PlugZap, AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { Toggle } from "@/components/ui/Toggle";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { useTranslation } from "@/components/I18nProvider";
import { api, describeApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { dateLocale } from "@/lib/i18n";

interface FacturapiConfig {
  cfdiEnabled: boolean;
  hasApiKey: boolean;
  apiKeyPreview: string | null;
  facturapiTestMode: boolean;
  cfdiDefaultProductKey: string;
  cfdiDefaultUnitKey: string;
  cfdiSeries: string;
  cfdiTaxIncluded: boolean;
  cfdiDefaultTaxRate: number;
  cfdiPortalUrl: string;
  cfdiDaysLimit: number;
}

interface TestResult {
  ok: boolean;
  mode: "test" | "production";
  legalName: string;
  rfc: string;
  taxSystem: string;
  hasCertificate: boolean;
  certExpiresAt: string | null;
}

interface StampedInvoice {
  id: number;
  invoiceNumber: string;
  billingCode: string | null;
  totalAmount: number;
  cfdiId: string;
  cfdiUuid: string | null;
  cfdiFolio: string | null;
  cfdiStatus: string | null;
  cfdiCustomerRfc: string | null;
  cfdiCustomerName: string | null;
  cfdiIssuedAt: string | null;
}

const SAT_UNIT_OPTIONS = [
  { value: "H87", label: "H87 — Pieza" },
  { value: "XBG", label: "XBG — Bolsa" },
  { value: "XPK", label: "XPK — Paquete" },
  { value: "XBX", label: "XBX — Caja" },
  { value: "KGM", label: "KGM — Kilogramo" },
  { value: "GRM", label: "GRM — Gramo" },
  { value: "LTR", label: "LTR — Litro" },
  { value: "E48", label: "E48 — Unidad de servicio" },
];

export function FacturapiTab({ sym }: { sym: string }) {
  const { t, language } = useTranslation();
  const { show } = useToast();
  const qc = useQueryClient();
  const { withPasswordConfirm } = usePasswordConfirm();

  const { data: cfg, isLoading } = useQuery({
    queryKey: ["facturapi", "settings"],
    queryFn: () => api.get<FacturapiConfig>("/facturapi/settings"),
  });

  if (isLoading || !cfg) {
    return <p className="text-sm text-foreground/50">{t("settings.facturapi.loading")}</p>;
  }

  return <FacturapiForm initial={cfg} sym={sym} language={language} qc={qc} show={show} withPasswordConfirm={withPasswordConfirm} />;
}

function FacturapiForm({
  initial,
  sym,
  language,
  qc,
  show,
  withPasswordConfirm,
}: {
  initial: FacturapiConfig;
  sym: string;
  language: "en" | "es";
  qc: ReturnType<typeof useQueryClient>;
  show: ReturnType<typeof useToast>["show"];
  withPasswordConfirm: ReturnType<typeof usePasswordConfirm>["withPasswordConfirm"];
}) {
  const { t } = useTranslation();
  const [cfdiEnabled, setCfdiEnabled] = useState(initial.cfdiEnabled);
  const [apiKey, setApiKey] = useState("");
  const [productKey, setProductKey] = useState(initial.cfdiDefaultProductKey);
  const [unitKey, setUnitKey] = useState(initial.cfdiDefaultUnitKey);
  const [series, setSeries] = useState(initial.cfdiSeries);
  const [taxIncluded, setTaxIncluded] = useState(initial.cfdiTaxIncluded);
  const [defaultTaxRate, setDefaultTaxRate] = useState(String(initial.cfdiDefaultTaxRate));
  const [portalUrl, setPortalUrl] = useState(initial.cfdiPortalUrl);
  const [daysLimit, setDaysLimit] = useState(String(initial.cfdiDaysLimit));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState("");

  const { data: stamped } = useQuery({
    queryKey: ["facturapi", "invoices"],
    queryFn: () => api.get<StampedInvoice[]>("/facturapi/invoices"),
  });

  async function save(clearKey = false) {
    setSaving(true);
    try {
      const payload = {
        cfdiEnabled,
        ...(clearKey ? { apiKey: "__CLEAR__" } : apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        cfdiDefaultProductKey: productKey.trim(),
        cfdiDefaultUnitKey: unitKey,
        cfdiSeries: series.trim(),
        cfdiTaxIncluded: taxIncluded,
        cfdiDefaultTaxRate: Number(defaultTaxRate) || 0,
        cfdiPortalUrl: portalUrl.trim(),
        cfdiDaysLimit: Math.max(0, Math.min(365, parseInt(daysLimit, 10) || 0)),
      };
      const updated = await withPasswordConfirm(t("settings.facturapi.confirmSave"), (confirmPassword) =>
        api.put<FacturapiConfig>("/facturapi/settings", { ...payload, confirmPassword })
      );
      if (!updated) return;
      setApiKey("");
      qc.setQueryData(["facturapi", "settings"], updated);
      qc.invalidateQueries({ queryKey: ["settings"] });
      show(t("settings.facturapi.saved"), "success");
    } catch (e) {
      show(describeApiError(e, t("settings.facturapi.saveFailed")), "error");
    } finally {
      setSaving(false);
    }
  }

  async function testConn() {
    setTesting(true);
    setTestError("");
    setTestResult(null);
    try {
      const res = await api.post<TestResult>("/facturapi/test", apiKey.trim() ? { apiKey: apiKey.trim() } : {});
      setTestResult(res);
      show(t("settings.facturapi.testOk"), "success");
    } catch (e) {
      const msg = describeApiError(e, t("settings.facturapi.testFailed"));
      setTestError(msg);
      show(msg, "error");
    } finally {
      setTesting(false);
    }
  }

  const locale = dateLocale(language);

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Card className="flex flex-col gap-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t("settings.facturapi.title")}</h2>
            <p className="mt-1 text-sm text-foreground-muted">{t("settings.facturapi.desc")}</p>
          </div>
          <Link href="/facturar" target="_blank">
            <Button type="button" variant="secondary">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              {t("settings.facturapi.openPortal")}
            </Button>
          </Link>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface-muted/60 p-4 text-xs leading-relaxed text-foreground-muted">
          <p className="font-semibold text-foreground">{t("settings.facturapi.howToTitle")}</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-4">
            <li>
              {t("settings.facturapi.step1Before")}
              <a href="https://www.facturapi.io/" target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">
                facturapi.io
              </a>
              {t("settings.facturapi.step1After")}
            </li>
            <li>{t("settings.facturapi.step2")}</li>
            <li>{t("settings.facturapi.step3")}</li>
          </ol>
        </div>

        <Toggle
          label={t("settings.facturapi.enableLabel")}
          description={t("settings.facturapi.enableDesc")}
          checked={cfdiEnabled}
          onChange={setCfdiEnabled}
        />

        <div className="flex flex-col gap-2">
          <Field
            label={t("settings.facturapi.apiKeyLabel")}
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              initial.hasApiKey
                ? t("settings.facturapi.apiKeyStored", { preview: initial.apiKeyPreview || "" })
                : "sk_test_... / sk_live_..."
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-foreground-muted">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              {initial.hasApiKey
                ? initial.facturapiTestMode
                  ? t("settings.facturapi.modeTest")
                  : t("settings.facturapi.modeLive")
                : t("settings.facturapi.notConnected")}
            </span>
            <Button type="button" variant="secondary" onClick={testConn} disabled={testing || (!apiKey.trim() && !initial.hasApiKey)}>
              <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
              {testing ? t("settings.facturapi.testing") : t("settings.facturapi.testBtn")}
            </Button>
            {initial.hasApiKey && (
              <Button type="button" variant="ghost" onClick={() => save(true)} disabled={saving}>
                {t("settings.facturapi.clearKey")}
              </Button>
            )}
          </div>
          {testResult && (
            <div className="mt-1 flex items-start gap-2 rounded-lg bg-success-soft px-3 py-2 text-xs text-success">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  {testResult.legalName} {testResult.rfc ? `(${testResult.rfc})` : ""} ·{" "}
                  {testResult.mode === "production" ? t("settings.facturapi.modeLive") : t("settings.facturapi.modeTest")}
                </p>
                <p>
                  {testResult.hasCertificate
                    ? t("settings.facturapi.certOk")
                    : t("settings.facturapi.certMissing")}
                </p>
              </div>
            </div>
          )}
          {testError && (
            <div className="mt-1 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{testError}</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={t("settings.facturapi.productKeyLabel")}
            value={productKey}
            onChange={(e) => setProductKey(e.target.value)}
            placeholder="50192100"
          />
          <Select
            label={t("settings.facturapi.unitKeyLabel")}
            options={SAT_UNIT_OPTIONS}
            value={unitKey}
            onChange={(e) => setUnitKey(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field
            label={t("settings.facturapi.seriesLabel")}
            value={series}
            onChange={(e) => setSeries(e.target.value)}
            placeholder="F"
          />
          <Select
            label={t("settings.facturapi.defaultTaxLabel")}
            options={[
              { value: "0", label: "0% (Tasa 0)" },
              { value: "16", label: "16% (IVA general)" },
              { value: "8", label: "8% (Frontera)" },
            ]}
            value={defaultTaxRate}
            onChange={(e) => setDefaultTaxRate(e.target.value)}
          />
          <Field
            label={t("settings.facturapi.daysLimitLabel")}
            type="number"
            min={0}
            max={365}
            value={daysLimit}
            onChange={(e) => setDaysLimit(e.target.value)}
          />
        </div>

        <Toggle
          label={t("settings.facturapi.taxIncludedLabel")}
          description={t("settings.facturapi.taxIncludedDesc")}
          checked={taxIncluded}
          onChange={setTaxIncluded}
        />

        <Field
          label={t("settings.facturapi.portalUrlLabel")}
          value={portalUrl}
          onChange={(e) => setPortalUrl(e.target.value)}
          placeholder="https://facturas.tunegocio.com/facturar"
        />
        <p className="-mt-2 text-xs text-foreground-muted">{t("settings.facturapi.portalUrlHint")}</p>

        <div>
          <Button type="button" onClick={() => save(false)} disabled={saving}>
            {saving ? t("settings.facturapi.saving") : t("settings.facturapi.save")}
          </Button>
        </div>
      </Card>

      <Card className="p-6">
        <div className="mb-3 flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-brand" aria-hidden="true" />
          <h3 className="text-base font-semibold text-foreground">{t("settings.facturapi.recentTitle")}</h3>
        </div>
        {!stamped || stamped.length === 0 ? (
          <p className="text-sm text-foreground-muted">{t("settings.facturapi.recentEmpty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-foreground-muted">
                  <th className="py-2 pr-3">{t("settings.facturapi.colFolio")}</th>
                  <th className="py-2 pr-3">{t("settings.facturapi.colCode")}</th>
                  <th className="py-2 pr-3">{t("settings.facturapi.colCustomer")}</th>
                  <th className="py-2 pr-3">{t("settings.facturapi.colUuid")}</th>
                  <th className="py-2 text-right">{t("settings.facturapi.colTotal")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {stamped.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2 pr-3 font-medium">{inv.cfdiFolio || inv.invoiceNumber}</td>
                    <td className="py-2 pr-3 font-mono">{inv.billingCode}</td>
                    <td className="py-2 pr-3">
                      <span className="font-medium">{inv.cfdiCustomerRfc}</span>
                      {inv.cfdiCustomerName && <span className="block text-foreground-muted">{inv.cfdiCustomerName}</span>}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-foreground-muted">
                      {inv.cfdiUuid || "—"}
                      {inv.cfdiIssuedAt && <span className="block font-sans">{new Date(inv.cfdiIssuedAt).toLocaleDateString(locale)}</span>}
                    </td>
                    <td className="tabular py-2 text-right font-medium">{formatMoney(inv.totalAmount, sym)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
