"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import { CheckCircle2, Download, FileCode2, FileText, Mail, ReceiptText, Search, AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { Button } from "@/components/ui/Button";
import { BrandFooter } from "@/components/BrandFooter";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";

interface CatalogItem {
  code: string;
  label: string;
}

interface PortalConfig {
  shopName?: string;
  cfdiEnabled: boolean;
  configured: boolean;
  testMode?: boolean;
  currencyCode?: string;
  daysLimit?: number;
  taxSystems: CatalogItem[];
  cfdiUses: CatalogItem[];
}

interface CfdiInfo {
  id: string;
  uuid: string | null;
  folio: string | null;
  status: string;
  customerRfc: string | null;
  customerName: string | null;
  use: string | null;
  issuedAt: string | null;
}

interface TicketInfo {
  billingCode: string;
  invoiceNumber: string;
  createdAt: string;
  totalAmount: number;
  currencySymbol: string;
  paymentMethod: string;
  items: { name: string; quantity: number; unit: string | null; price: number; total: number }[];
  cfdi: CfdiInfo | null;
}

interface LookupResponse {
  alreadyInvoiced: boolean;
  readyToStamp: boolean;
  invoice: TicketInfo;
}

export function FacturarPortal({ initialCode = "" }: { initialCode?: string }) {
  const params = useSearchParams();
  const normalizedInitial = (initialCode || params.get("codigo") || "").trim().toUpperCase();
  const [config, setConfig] = useState<PortalConfig | null>(null);
  const [billingCode, setBillingCode] = useState(normalizedInitial);
  const [total, setTotal] = useState(params.get("total") || "");
  const [step, setStep] = useState<"lookup" | "form" | "done">("lookup");
  const [ticket, setTicket] = useState<TicketInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [autoChecked, setAutoChecked] = useState(false);

  const [rfc, setRfc] = useState("");
  const [legalName, setLegalName] = useState("");
  const [zip, setZip] = useState("");
  const [taxSystem, setTaxSystem] = useState("616");
  const [use, setUse] = useState("G03");
  const [email, setEmail] = useState("");
  const [cardType, setCardType] = useState<"debit" | "credit">("debit");
  const [emailMsg, setEmailMsg] = useState("");
  const [sendingEmail, setSendingEmail] = useState(false);

  useEffect(() => {
    api
      .get<PortalConfig>("/public/facturar/config")
      .then(setConfig)
      .catch(() => {});
  }, []);

  async function runLookup(codeToCheck: string, totalToCheck: string) {
    setError("");
    setBusy(true);
    try {
      const res = await api.post<LookupResponse>("/public/facturar/lookup", {
        billingCode: codeToCheck.trim(),
        total: Number(totalToCheck),
      });
      setTicket(res.invoice);
      setStep(res.alreadyInvoiced ? "done" : "form");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudo consultar tu ticket.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const qCode = normalizedInitial || params.get("codigo");
    const qTotal = params.get("total");
    if (!autoChecked && qCode && qTotal) {
      setAutoChecked(true);
      runLookup(qCode, qTotal);
    }
  }, [normalizedInitial, params, autoChecked]);

  async function handleLookupSubmit(e: React.FormEvent) {
    e.preventDefault();
    await runLookup(billingCode, total);
  }

  async function handleIssueSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ticket) return;
    setError("");
    setBusy(true);
    try {
      const res = await api.post<{ invoice: TicketInfo }>("/invoices/self-service", {
        billingCode: ticket.billingCode,
        total: ticket.totalAmount,
        rfc: rfc.trim().toUpperCase(),
        legalName: legalName.trim().toUpperCase(),
        taxSystem,
        zip: zip.trim(),
        use,
        email: email.trim(),
        cardType,
      });
      setTicket(res.invoice);
      setStep("done");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudo timbrar la factura.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResendEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!ticket || !email.trim()) return;
    setEmailMsg("");
    setSendingEmail(true);
    try {
      await api.post("/public/facturar/resend-email", {
        billingCode: ticket.billingCode,
        total: ticket.totalAmount,
        email: email.trim(),
      });
      setEmailMsg(`Factura enviada a ${email.trim()}.`);
    } catch (e) {
      setEmailMsg(e instanceof ApiError ? e.message : "No se pudo enviar el correo.");
    } finally {
      setSendingEmail(false);
    }
  }

  const downloadUrl = (format: "pdf" | "xml" | "zip") =>
    ticket
      ? `/api/public/facturar/download/${encodeURIComponent(ticket.billingCode)}/${format}?total=${encodeURIComponent(
          String(ticket.totalAmount)
        )}`
      : "#";

  return (
    <main className="flex min-h-screen flex-1 flex-col items-center justify-center gap-6 bg-background px-4 py-10">
      <Card className="w-full max-w-xl p-6 sm:p-8">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <Image src="/logo.png" alt={config?.shopName || "Palomera POS"} width={56} height={56} className="h-14 w-14 rounded-full" priority />
          <h1 className="text-xl font-semibold text-foreground">Portal de autofacturación</h1>
          <p className="text-sm text-foreground-muted">
            {config?.shopName ? `${config.shopName} · ` : ""}Genera tu factura CFDI 4.0 con el código de tu ticket.
          </p>
        </div>

        {config && (!config.cfdiEnabled || !config.configured) && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3.5 text-xs text-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <p className="font-semibold">Conexión con Facturapi pendiente</p>
              <p className="mt-0.5 text-foreground-muted">
                La tienda aún no conecta su clave de Facturapi. Conserva tu ticket con su folio de facturación para timbrarlo en cuanto quede activa.
              </p>
            </div>
          </div>
        )}

        {step === "lookup" && (
          <form onSubmit={handleLookupSubmit} className="flex flex-col gap-4">
            <Field
              label="Folio de facturación del ticket"
              placeholder="Ej. PAL-7K4M9P"
              value={billingCode}
              onChange={(e) => setBillingCode(e.target.value.toUpperCase())}
              required
            />
            <Field
              label="Monto total exacto del ticket"
              type="number"
              step="0.01"
              min="0.01"
              placeholder="Ej. 145.00"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              required
            />
            <p className="-mt-1 text-xs text-foreground-muted">
              Por seguridad, confirma el monto total exacto impreso en tu ticket junto al folio <b>{billingCode || "PAL-XXXXXX"}</b>.
            </p>
            {error && (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy || !billingCode.trim() || !total.trim()} className="w-full">
              <Search className="h-4 w-4" aria-hidden="true" />
              {busy ? "Verificando ticket…" : "Validar y continuar"}
            </Button>
          </form>
        )}

        {step === "form" && ticket && (
          <div className="flex flex-col gap-5">
            <div className="rounded-xl border border-border-subtle bg-surface-muted/50 p-4 text-sm">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <ReceiptText className="h-4 w-4 text-brand" aria-hidden="true" />
                  Ticket #{ticket.invoiceNumber} · {ticket.billingCode}
                </span>
                <span className="tabular font-bold text-brand">{formatMoney(ticket.totalAmount, ticket.currencySymbol)}</span>
              </div>
              <p className="mb-2 text-xs text-foreground-muted">{new Date(ticket.createdAt).toLocaleString("es-MX")}</p>
              <ul className="divide-y divide-border-subtle text-xs">
                {ticket.items.map((it, idx) => (
                  <li key={idx} className="flex justify-between py-1">
                    <span>
                      {it.quantity}× {it.name}
                    </span>
                    <span className="tabular">{formatMoney(it.total, ticket.currencySymbol)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <form onSubmit={handleIssueSubmit} className="flex flex-col gap-3.5">
              <h2 className="text-sm font-semibold text-foreground">Datos fiscales (CFDI 4.0)</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label="RFC"
                  placeholder="XAXX010101000"
                  value={rfc}
                  onChange={(e) => setRfc(e.target.value.toUpperCase())}
                  maxLength={13}
                  required
                />
                <Field
                  label="Código Postal fiscal"
                  placeholder="06600"
                  value={zip}
                  onChange={(e) => setZip(e.target.value.replace(/\D/g, "").slice(0, 5))}
                  maxLength={5}
                  required
                />
              </div>
              <Field
                label="Razón social (mayúsculas, sin régimen societario)"
                placeholder="EJ. JUAN PEREZ LOPEZ o ESCUELA MODELO"
                value={legalName}
                onChange={(e) => setLegalName(e.target.value.toUpperCase())}
                required
              />
              <Select
                label="Régimen fiscal (SAT)"
                options={(config?.taxSystems ?? []).map((t) => ({ value: t.code, label: t.label }))}
                value={taxSystem}
                onChange={(e) => setTaxSystem(e.target.value)}
              />
              <Select
                label="Uso de CFDI"
                options={(config?.cfdiUses ?? []).map((u) => ({ value: u.code, label: u.label }))}
                value={use}
                onChange={(e) => setUse(e.target.value)}
              />
              {ticket.paymentMethod === "CARD" && (
                <Select
                  label="Tipo de tarjeta utilizada"
                  options={[
                    { value: "debit", label: "28 — Tarjeta de débito" },
                    { value: "credit", label: "04 — Tarjeta de crédito" },
                  ]}
                  value={cardType}
                  onChange={(e) => setCardType(e.target.value as "debit" | "credit")}
                />
              )}
              <Field
                label="Correo electrónico (para enviarte PDF y XML)"
                type="email"
                placeholder="tu@correo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />

              {error && (
                <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              )}

              <div className="mt-1 flex gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setStep("lookup");
                    setError("");
                  }}
                  className="flex-1"
                >
                  Buscar otro ticket
                </Button>
                <Button type="submit" disabled={busy || !config?.cfdiEnabled || !config?.configured} className="flex-1">
                  {busy ? "Timbrando factura…" : "Generar factura"}
                </Button>
              </div>
            </form>
          </div>
        )}

        {step === "done" && ticket?.cfdi && (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3 rounded-xl border border-success/30 bg-success-soft p-4 text-sm text-success">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">¡Tu factura ya está lista!</p>
                <p className="text-xs opacity-90">
                  Folio: {ticket.cfdi.folio || ticket.invoiceNumber} · Total {formatMoney(ticket.totalAmount, ticket.currencySymbol)}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-1 gap-2 rounded-xl border border-border p-4 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-foreground-muted">RFC receptor</dt>
                <dd className="font-mono font-semibold">{ticket.cfdi.customerRfc}</dd>
              </div>
              <div>
                <dt className="text-foreground-muted">Razón social</dt>
                <dd className="font-medium">{ticket.cfdi.customerName}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-foreground-muted">Folio Fiscal (UUID SAT)</dt>
                <dd className="break-all font-mono font-medium">{ticket.cfdi.uuid || "Timbrada"}</dd>
              </div>
            </dl>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <a href={downloadUrl("pdf")} download className="contents">
                <Button type="button" className="w-full">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  Descargar PDF
                </Button>
              </a>
              <a href={downloadUrl("xml")} download className="contents">
                <Button type="button" variant="secondary" className="w-full">
                  <FileCode2 className="h-4 w-4" aria-hidden="true" />
                  Descargar XML
                </Button>
              </a>
              <a href={downloadUrl("zip")} download className="contents">
                <Button type="button" variant="secondary" className="w-full">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Descargar ZIP
                </Button>
              </a>
            </div>

            <form onSubmit={handleResendEmail} className="flex flex-col gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:items-end">
              <div className="flex-1">
                <Field
                  label="Enviar PDF y XML por correo"
                  type="email"
                  placeholder="tu@correo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" variant="secondary" disabled={sendingEmail}>
                <Mail className="h-4 w-4" aria-hidden="true" />
                {sendingEmail ? "Enviando…" : "Enviar"}
              </Button>
            </form>
            {emailMsg && <p className="text-xs text-foreground-muted">{emailMsg}</p>}

            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setTicket(null);
                setError("");
                setEmailMsg("");
                setStep("lookup");
              }}
            >
              Facturar otro ticket
            </Button>
          </div>
        )}
      </Card>
      <BrandFooter />
    </main>
  );
}
