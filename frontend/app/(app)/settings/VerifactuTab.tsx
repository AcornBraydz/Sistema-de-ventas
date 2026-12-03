"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { Toggle } from "@/components/ui/Toggle";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { api, describeApiError } from "@/lib/api";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { useTranslation } from "@/components/I18nProvider";
import { dateLocale, type TranslationKey } from "@/lib/i18n";

interface Cfg {
  enabled: boolean;
  environment: "TEST" | "PRODUCTION";
  nif: string;
  series: string;
  nextNumber: number;
  hasCertificate: boolean;
  certSubject: string | null;
  certExpires: string | null;
  problems: string[];
  counts: Record<string, number>;
}
interface RecordRow {
  id: number;
  seq: number;
  invoiceType: string;
  invoiceNumber: string;
  issueDate: string;
  totalCents: number;
  status: "PENDING" | "ACCEPTED" | "ACCEPTED_WITH_ERRORS" | "REJECTED" | "ERROR";
  errorCode: string | null;
  errorText: string | null;
}
type Verify = { ok: true; checked: number } | { ok: false; checked: number; brokenAt: number; environment: string; reason: string };

const STATUS_KEYS: Record<RecordRow["status"], TranslationKey> = {
  PENDING: "settings.verifactu.status.PENDING",
  ACCEPTED: "settings.verifactu.status.ACCEPTED",
  ACCEPTED_WITH_ERRORS: "settings.verifactu.status.ACCEPTED_WITH_ERRORS",
  REJECTED: "settings.verifactu.status.REJECTED",
  ERROR: "settings.verifactu.status.ERROR",
};

export function VerifactuTab() {
  const { show } = useToast();
  const { t, language } = useTranslation();
  const locale = dateLocale(language);
  const { withPasswordConfirm } = usePasswordConfirm();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["verifactu"] });
  const { data } = useQuery({ queryKey: ["verifactu", "settings"], queryFn: () => api.get<Cfg>("/verifactu/settings") });
  const recs = useQuery({
    queryKey: ["verifactu", "records"],
    queryFn: () => api.get<{ items: RecordRow[]; total: number }>("/verifactu/records?take=50"),
    refetchInterval: 30_000,
  });
  const [f, setF] = useState<{ enabled: boolean; environment: "TEST" | "PRODUCTION"; nif: string; series: string } | null>(null);
  const [password, setPassword] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const cur = f ?? (data && { enabled: data.enabled, environment: data.environment, nif: data.nif, series: data.series });

  const save = useMutation({
    mutationFn: () => withPasswordConfirm(t("settings.verifactu.confirmSave"), (confirmPassword) => api.put<Cfg>("/verifactu/settings", { ...cur, confirmPassword })),
    onSuccess: (r) => {
      if (!r) return;
      show(t("settings.verifactu.saved"), "success");
      setF(null);
      refresh();
    },
    onError: (e) => show(describeApiError(e, t("settings.verifactu.saveFailed")), "error"),
  });
  const upload = useMutation({
    mutationFn: (chosen: File) =>
      withPasswordConfirm(t("settings.verifactu.confirmCertificate"), (confirmPassword) => {
        const form = new FormData();
        form.append("file", chosen);
        form.append("password", password);
        form.append("confirmPassword", confirmPassword);
        return api.upload<Cfg>("/verifactu/certificate", form);
      }),
    onSuccess: (r) => {
      if (!r) return;
      show(t("settings.verifactu.certSaved"), "success");
      setPassword("");
      if (file.current) file.current.value = "";
      refresh();
    },
    onError: (e) => show(describeApiError(e, t("settings.verifactu.certFailed")), "error"),
  });
  const send = useMutation({
    mutationFn: () => api.post<{ sent: number }>("/verifactu/send"),
    onSuccess: (r) => {
      show(
        r.sent
          ? t(r.sent === 1 ? "settings.verifactu.sentOne" : "settings.verifactu.sentMany", { count: r.sent })
          : t("settings.verifactu.nothingToSend"),
        "success"
      );
      refresh();
    },
    onError: (e) => show(describeApiError(e, t("settings.verifactu.sendFailed")), "error"),
  });
  const verify = useMutation({
    mutationFn: () => api.get<Verify>("/verifactu/verify"),
    onSuccess: (r) =>
      setResult(
        r.ok
          ? t(r.checked === 1 ? "settings.verifactu.chainOkOne" : "settings.verifactu.chainOkMany", { count: r.checked })
          : t("settings.verifactu.chainBroken", { seq: r.brokenAt, env: r.environment.toLowerCase(), reason: r.reason })
      ),
    onError: (e) => show(describeApiError(e, t("settings.verifactu.checkFailed")), "error"),
  });

  if (!cur || !data) return <p className="text-sm text-foreground-muted">{t("settings.verifactu.loading")}</p>;
  const set = (patch: Partial<typeof cur>) => setF({ ...cur, ...patch });
  const locked = Object.values(data.counts).some((n) => n > 0);

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex max-w-2xl flex-col gap-4 p-6">
        <h2 className="text-base font-semibold">{t("settings.verifactu.title")}</h2>
        <p className="text-sm text-foreground-muted">{t("settings.verifactu.desc")}</p>
        <div role="note" className="rounded-xl border border-border p-3 text-sm">
          <strong>{t("settings.verifactu.unverifiedTitle")}</strong> {t("settings.verifactu.unverifiedDesc")}
        </div>
        {data.problems.length > 0 && (
          <ul className="list-disc rounded-xl border border-danger/40 p-3 pl-7 text-sm text-danger">
            {data.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <Toggle label={t("settings.verifactu.toggle")} checked={cur.enabled} onChange={(v) => set({ enabled: v })} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("settings.verifactu.nif")} value={cur.nif} maxLength={9} disabled={locked} onChange={(e) => set({ nif: e.target.value.toUpperCase() })} />
          <Select
            label={t("settings.verifactu.environment")}
            value={cur.environment}
            onChange={(e) => set({ environment: e.target.value as "TEST" | "PRODUCTION" })}
            options={[
              { value: "TEST", label: t("settings.verifactu.envTest") },
              { value: "PRODUCTION", label: t("settings.verifactu.envProd") },
            ]}
          />
          <Field label={t("settings.verifactu.series")} value={cur.series} maxLength={12} disabled={locked} onChange={(e) => set({ series: e.target.value })} />
          <p className="self-end text-sm text-foreground-muted">
            {t("settings.verifactu.nextNumber", { series: data.series, number: String(data.nextNumber).padStart(6, "0") })}
          </p>
        </div>
        <div>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {t("settings.verifactu.save")}
          </Button>
        </div>
      </Card>

      <Card className="flex max-w-2xl flex-col gap-3 p-6">
        <h2 className="text-base font-semibold">{t("settings.verifactu.certTitle")}</h2>
        <p className="text-sm text-foreground-muted">{t("settings.verifactu.certDesc")}</p>
        <p className="text-sm">
          {data.hasCertificate
            ? `${t("settings.verifactu.certLoaded", { subject: data.certSubject ?? "" })}${
                data.certExpires ? t("settings.verifactu.certExpires", { date: new Date(data.certExpires).toLocaleDateString(locale) }) : ""
              }`
            : t("settings.verifactu.certNone")}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="flex flex-col gap-1 text-sm">
            {t("settings.verifactu.certFile")}
            <input ref={file} type="file" accept=".p12,.pfx" />
          </label>
          <Field label={t("settings.verifactu.certPassword")} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Button
            variant="secondary"
            disabled={upload.isPending}
            onClick={() => {
              const chosen = file.current?.files?.[0];
              if (!chosen) return show(t("settings.verifactu.certMissingFile"), "error");
              upload.mutate(chosen);
            }}
          >
            {t("settings.verifactu.upload")}
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-3 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">{t("settings.verifactu.recordsTitle")}</h2>
            <p className="text-sm text-foreground-muted">
              {Object.entries(data.counts)
                .map(([k, n]) => `${n} ${(STATUS_KEYS[k as RecordRow["status"]] ? t(STATUS_KEYS[k as RecordRow["status"]]) : k).toLowerCase()}`)
                .join(" · ") || t("settings.verifactu.noRecords")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}>
              {t("settings.verifactu.checkChain")}
            </Button>
            <Button variant="secondary" onClick={() => send.mutate()} disabled={send.isPending}>
              {t("settings.verifactu.sendNow")}
            </Button>
            <a href="/api/verifactu/export.xml" download>
              <Button variant="secondary">{t("settings.verifactu.exportXml")}</Button>
            </a>
          </div>
        </div>
        {result && (
          <p role="status" className="text-sm">
            {result}
          </p>
        )}
        {!recs.data || recs.data.items.length === 0 ? (
          <p className="text-sm text-foreground-muted">{t("settings.verifactu.recordsEmpty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-foreground-muted">
                <tr>
                  <th className="py-2 pr-4">{t("settings.verifactu.colInvoice")}</th>
                  <th className="py-2 pr-4">{t("settings.verifactu.colDate")}</th>
                  <th className="py-2 pr-4 text-right">{t("settings.verifactu.colTotal")}</th>
                  <th className="py-2 pr-4">{t("settings.verifactu.colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {recs.data.items.map((r) => (
                  <tr key={r.id} className="border-t border-border align-top">
                    <td className="py-2 pr-4 font-mono text-xs">
                      {r.invoiceNumber} <span className="text-foreground-muted">{r.invoiceType}</span>
                    </td>
                    <td className="py-2 pr-4">{r.issueDate}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{(r.totalCents / 100).toFixed(2)}</td>
                    <td className={`py-2 pr-4 ${r.status === "REJECTED" ? "text-danger" : ""}`}>
                      {t(STATUS_KEYS[r.status])}
                      {r.errorText && (
                        <span className="block text-xs text-foreground-muted">
                          {r.errorCode ? `${r.errorCode}: ` : ""}
                          {r.errorText}
                        </span>
                      )}
                    </td>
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
