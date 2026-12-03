// Mexico CFDI 4.0 self-billing integration via Facturapi (https://www.facturapi.io/).
// Secret API key (`sk_test_...` / `sk_live_...`) is AES-GCM encrypted at rest via
// lib/secretBox.js and never returned in clear. Tickets get an unguessable 8-char
// alphanumeric billingCode at checkout (e.g. "K7M4P9X2", printed as "K7M4-P9X2")
// so customers can self-issue their CFDI 4.0 invoice on /facturar using the code
// plus exact ticket total.

const crypto = require('crypto');
const { z } = require('zod');
const prisma = require('./prisma');
const { encrypt, decrypt } = require('./secretBox');
const { getSettings } = require('./settings');
const { httpError } = require('./http');
const { round2 } = require('./pricing');
const supabaseSync = require('./supabase');

const { env } = require('../config/env');
const configuredKey = (shop) => env.FACTURAPI_API_KEY || decrypt(shop?.facturapiApiKeyEnc);

const FACTURAPI_BASE = 'https://www.facturapi.io/v2';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (no 0/O/1/I/L)
const RFC_RE = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

// Official SAT CFDI 4.0 Regímenes Fiscales (c_RegimenFiscal)
const TAX_SYSTEMS = [
  { code: '601', label: '601 — General de Ley Personas Morales' },
  { code: '603', label: '603 — Personas Morales con Fines no Lucrativos' },
  { code: '605', label: '605 — Sueldos y Salarios e Ingresos Asimilados a Salarios' },
  { code: '606', label: '606 — Arrendamiento' },
  { code: '608', label: '608 — Demás ingresos' },
  { code: '610', label: '610 — Residentes en el Extranjero sin Establecimiento Permanente' },
  { code: '611', label: '611 — Ingresos por Dividendos (socios y accionistas)' },
  { code: '612', label: '612 — Personas Físicas con Actividades Empresariales y Profesionales' },
  { code: '614', label: '614 — Ingresos por intereses' },
  { code: '616', label: '616 — Sin obligaciones fiscales' },
  { code: '620', label: '620 — Sociedades Cooperativas de Producción' },
  { code: '621', label: '621 — Incorporación Fiscal' },
  { code: '625', label: '625 — Régimen de las Actividades Empresariales con ingresos a través de Plataformas Tecnológicas' },
  { code: '626', label: '626 — Régimen Simplificado de Confianza (RESICO)' },
];

// Official SAT CFDI 4.0 Usos de CFDI (c_UsoCFDI)
const CFDI_USES = [
  { code: 'G03', label: 'G03 — Gastos en general' },
  { code: 'G01', label: 'G01 — Adquisición de mercancías' },
  { code: 'S01', label: 'S01 — Sin efectos fiscales' },
  { code: 'I01', label: 'I01 — Construcciones' },
  { code: 'I04', label: 'I04 — Equipo de cómputo y accesorios' },
  { code: 'I08', label: 'I08 — Otra maquinaria y equipo' },
  { code: 'D01', label: 'D01 — Honorarios médicos, dentales y gastos hospitalarios' },
];

// Map SAT c_ClaveUnidad or legacy POS unit codes to SAT c_ClaveUnidad
const UNIT_TO_SAT = {
  H87: 'H87',
  XBG: 'XBG',
  XBE: 'XBE',
  XPK: 'XPK',
  XBX: 'XBX',
  BO: 'BO',
  XCA: 'XCA',
  DZN: 'DZN',
  GRM: 'GRM',
  KGM: 'KGM',
  LTR: 'LTR',
  MTR: 'MTR',
  E48: 'E48',
  ACT: 'ACT',
  XUN: 'XUN',
  BAG: 'XBG',
  BAL: 'XBE',
  BDL: 'XPK',
  BOX: 'XBX',
  BTL: 'BO',
  CAN: 'XCA',
  CTN: 'XBX',
  DOZ: 'DZN',
  GMS: 'GRM',
  KGS: 'KGM',
  KLR: 'LTR',
  MLT: 'MLT',
  PAC: 'XPK',
  PCS: 'H87',
  SET: 'SET',
  UNT: 'H87',
  OTH: 'H87',
};

function generateBillingCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[bytes[i] & 31];
  }
  return `${env.INVOICE_CODE_PREFIX || 'PAL'}-${out}`;
}

function normalizeBillingCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function formatBillingCode(code) {
  const clean = normalizeBillingCode(code);
  const raw = String(code || '').trim().toUpperCase();
  if (/^[A-Z]{2,8}-[A-Z2-9]{6}$/.test(raw)) return raw;
  const prefix = [...new Set([env.INVOICE_CODE_PREFIX, 'PAL', 'POS'].filter(Boolean))]
    .find((value) => clean.length === value.length + 6 && clean.startsWith(value));
  if (prefix) return `${prefix}-${clean.slice(prefix.length)}`;
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return clean;
}

function mapPaymentForm(paymentMethod, cardType = 'debit') {
  if (paymentMethod === 'CASH') return '01'; // Efectivo
  if (paymentMethod === 'CARD') return cardType === 'credit' ? '04' : '28'; // 04 Crédito / 28 Débito
  if (paymentMethod === 'UPI') return '03'; // Transferencia electrónica de fondos
  return '99'; // Por definir
}

function maskApiKey(key) {
  if (!key) return null;
  const s = String(key);
  if (s.length <= 12) return '••••••••';
  return `${s.slice(0, 8)}••••${s.slice(-4)}`;
}

async function createUniqueBillingCode(tx) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const code = generateBillingCode(6);
    const norm = normalizeBillingCode(code);
    const exists = await tx.invoice.findFirst({
      where: { OR: [{ billingCode: code }, { billingCode: norm }] },
      select: { id: true },
    });
    if (!exists) return code;
  }
  throw new Error('No se pudo generar un código de facturación único');
}

const settingsSchema = z.object({
  cfdiEnabled: z.boolean().optional(),
  apiKey: z.string().trim().max(200).optional(), // empty string = keep existing; "__CLEAR__" = remove
  cfdiDefaultProductKey: z
    .string()
    .trim()
    .regex(/^\d{8}$/, 'La clave de producto/servicio SAT debe tener exactamente 8 dígitos')
    .optional(),
  cfdiDefaultUnitKey: z.string().trim().min(2).max(5).toUpperCase().optional(),
  cfdiSeries: z.string().trim().max(10).optional(),
  cfdiTaxIncluded: z.boolean().optional(),
  cfdiDefaultTaxRate: z.number().min(0).max(100).optional(),
  cfdiPortalUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => !v || /^https?:\/\//i.test(v), 'La URL del portal debe iniciar con http:// o https://')
    .optional()
    .or(z.literal('')),
  cfdiDaysLimit: z.number().int().min(0).max(365).optional(),
});

async function getFacturapiSettings() {
  const shop = await getSettings();
  if (!shop) throw httpError('La configuración del negocio aún no está lista', 400);
  const plainKey = configuredKey(shop);
  return {
    cfdiEnabled: Boolean(shop.cfdiEnabled),
    hasApiKey: Boolean(plainKey),
    apiKeyPreview: maskApiKey(plainKey),
    facturapiTestMode: plainKey ? plainKey.startsWith('sk_test_') : Boolean(shop.facturapiTestMode),
    cfdiDefaultProductKey: shop.cfdiDefaultProductKey || '50192100',
    cfdiDefaultUnitKey: shop.cfdiDefaultUnitKey || 'H87',
    cfdiSeries: shop.cfdiSeries || 'F',
    cfdiTaxIncluded: shop.cfdiTaxIncluded !== false,
    cfdiDefaultTaxRate: Number(shop.cfdiDefaultTaxRate ?? 0),
    cfdiPortalUrl: shop.cfdiPortalUrl || '',
    cfdiDaysLimit: Number(shop.cfdiDaysLimit ?? 30),
  };
}

async function saveFacturapiSettings(body) {
  const shop = await getSettings();
  if (!shop) throw httpError('La configuración del negocio aún no está lista', 400);
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw httpError(first || 'Datos inválidos para configuración de Facturapi', 400);
  }
  const d = parsed.data;
  const update = {};
  if ('cfdiEnabled' in d) update.cfdiEnabled = d.cfdiEnabled;
  if ('cfdiDefaultProductKey' in d) update.cfdiDefaultProductKey = d.cfdiDefaultProductKey;
  if ('cfdiDefaultUnitKey' in d) update.cfdiDefaultUnitKey = d.cfdiDefaultUnitKey;
  if ('cfdiSeries' in d) update.cfdiSeries = d.cfdiSeries;
  if ('cfdiTaxIncluded' in d) update.cfdiTaxIncluded = d.cfdiTaxIncluded;
  if ('cfdiDefaultTaxRate' in d) update.cfdiDefaultTaxRate = d.cfdiDefaultTaxRate;
  if ('cfdiPortalUrl' in d) update.cfdiPortalUrl = d.cfdiPortalUrl || null;
  if ('cfdiDaysLimit' in d) update.cfdiDaysLimit = d.cfdiDaysLimit;

  if (d.apiKey === '__CLEAR__') {
    update.facturapiApiKeyEnc = null;
    update.facturapiTestMode = true;
  } else if (d.apiKey) {
    if (!/^(sk_test_|sk_live_)[A-Za-z0-9_-]{8,}$/.test(d.apiKey)) {
      throw httpError('La Secret Key de Facturapi debe iniciar con sk_test_ o sk_live_', 400);
    }
    update.facturapiApiKeyEnc = encrypt(d.apiKey);
    update.facturapiTestMode = d.apiKey.startsWith('sk_test_');
  }

  await prisma.shopSettings.update({ where: { id: shop.id }, data: update });
  return getFacturapiSettings();
}

async function facturapiRequest(apiKey, method, path, body, fetchImpl = fetch) {
  const res = await fetchImpl(`${FACTURAPI_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12_000),
    redirect: 'error',
  });
  const ct = res.headers?.get?.('content-type') || '';
  if (ct.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.error || `Error de Facturapi (${res.status})`;
      const err = httpError(msg, res.status === 409 ? 409 : res.status >= 400 && res.status < 500 ? 400 : 502);
      err.providerCode = data?.code;
      throw err;
    }
    return data;
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw httpError(txt || `Error de Facturapi (${res.status})`, 502);
  }
  return res;
}

async function testConnection(overrideKey, fetchImpl = fetch) {
  let apiKey = (overrideKey || '').trim();
  if (!apiKey) {
    const shop = await getSettings();
    apiKey = configuredKey(shop) || '';
  }
  if (!apiKey) {
    throw httpError('Primero ingresa y guarda tu Secret API Key de Facturapi (sk_test_ o sk_live_).', 400);
  }
  const org = await facturapiRequest(apiKey, 'GET', '/organizations/me', undefined, fetchImpl);
  return {
    ok: true,
    mode: apiKey.startsWith('sk_live_') || org.is_live ? 'production' : 'test',
    legalName: org?.legal?.legal_name || org?.legal?.name || org?.name || 'Organización conectada',
    rfc: org?.legal?.tax_id || '',
    taxSystem: org?.legal?.tax_system || '',
    hasCertificate: Boolean(org?.certificate?.has_certificate),
    certExpiresAt: org?.certificate?.expires_at || null,
  };
}

async function listStampedInvoices(take = 50) {
  return prisma.invoice.findMany({
    where: { cfdiId: { not: null } },
    orderBy: { cfdiIssuedAt: 'desc' },
    take: Math.min(Math.max(Number(take) || 50, 1), 200),
    select: {
      id: true,
      invoiceNumber: true,
      billingCode: true,
      totalAmount: true,
      cfdiId: true,
      cfdiUuid: true,
      cfdiFolio: true,
      cfdiStatus: true,
      cfdiCustomerRfc: true,
      cfdiCustomerName: true,
      cfdiUse: true,
      cfdiIssuedAt: true,
    },
  });
}

async function findAndValidateTicket({ billingCode, total, forDownload = false }) {
  const rawUpper = String(billingCode || '').trim().toUpperCase();
  const code = normalizeBillingCode(billingCode);
  const formatted = formatBillingCode(code);
  if (code.length < 6 || code.length > 20) {
    throw httpError('Ingresa un código de facturación válido (p. ej. PAL-7K4M9P).', 400);
  }
  const totalNum = Number(total);
  if (!Number.isFinite(totalNum) || totalNum <= 0) {
    throw httpError('Ingresa el monto total exacto de tu ticket.', 400);
  }

  const [localInvoice, shop] = await Promise.all([
    prisma.invoice.findFirst({
      where: { OR: [{ billingCode: rawUpper }, { billingCode: code }, { billingCode: formatted }] },
      include: { items: { include: { product: { select: { hsn: true } } } } },
    }),
    getSettings(),
  ]);

  let invoice = localInvoice;
  if (!invoice && supabaseSync.isConfigured()) {
    invoice = await supabaseSync.findSaleByInvoiceCode(formatted).catch(() => null);
  }

  if (!invoice || round2(totalNum) !== round2(invoice.totalAmount)) {
    throw httpError('No encontramos ningún ticket que coincida con ese código y monto total.', 404);
  }
  if (invoice.status && invoice.status !== 'completed') {
    throw httpError('Este ticket aún está pendiente de cobro o fue cancelado.', 400);
  }
  if (!shop) throw httpError('La tienda aún no ha completado su configuración.', 503);

  if (invoice.totalAmount <= 0 || invoice.refundValue >= invoice.totalAmount) {
    throw httpError('Este ticket fue reembolsado o no tiene monto facturable.', 400);
  }

  if (!forDownload && !invoice.cfdiId && shop.cfdiDaysLimit > 0) {
    const ageMs = Date.now() - new Date(invoice.createdAt).getTime();
    const limitMs = shop.cfdiDaysLimit * 24 * 60 * 60 * 1000;
    if (ageMs > limitMs) {
      throw httpError(`El plazo de ${shop.cfdiDaysLimit} días para facturar este ticket ya venció.`, 400);
    }
  }

  return { invoice, shop };
}

function serializePublicInvoice(invoice, shop) {
  return {
    billingCode: formatBillingCode(invoice.billingCode),
    invoiceNumber: invoice.invoiceNumber,
    createdAt: invoice.createdAt,
    totalAmount: invoice.totalAmount,
    currencySymbol: shop.currencySymbol || 'Mex$',
    paymentMethod: invoice.paymentMethod,
    items: invoice.items.map((it) => ({
      name: it.name,
      quantity: it.quantity,
      unit: it.unit,
      price: it.price,
      total: it.total,
    })),
    cfdi: invoice.cfdiId
      ? {
          id: invoice.cfdiId,
          uuid: invoice.cfdiUuid,
          folio: invoice.cfdiFolio,
          status: invoice.cfdiStatus || 'valid',
          customerRfc: invoice.cfdiCustomerRfc,
          customerName: invoice.cfdiCustomerName,
          use: invoice.cfdiUse,
          issuedAt: invoice.cfdiIssuedAt,
        }
      : null,
  };
}

async function lookupTicketForBilling({ billingCode, total }) {
  const { invoice, shop } = await findAndValidateTicket({ billingCode, total });
  return {
    alreadyInvoiced: Boolean(invoice.cfdiId),
    readyToStamp: Boolean(shop.cfdiEnabled && configuredKey(shop)),
    invoice: serializePublicInvoice(invoice, shop),
  };
}

const issueSchema = z.object({
  billingCode: z.string().trim().min(6).max(24),
  total: z.coerce.number().positive(),
  rfc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(RFC_RE, 'El RFC debe tener 12 o 13 caracteres válidos (ej. XAXX010101000).'),
  legalName: z
    .string()
    .trim()
    .min(2, 'Ingresa la razón social o nombre completo tal como aparece en tu constancia fiscal.')
    .max(254),
  taxSystem: z.enum(TAX_SYSTEMS.map((t) => t.code), { message: 'Selecciona un régimen fiscal válido del SAT.' }),
  zip: z
    .string()
    .trim()
    .regex(/^\d{5}$/, 'El código postal fiscal debe tener 5 dígitos.'),
  use: z.enum(CFDI_USES.map((u) => u.code), { message: 'Selecciona un uso de CFDI válido.' }),
  email: z.string().trim().email('Ingresa un correo electrónico válido.').max(200).optional().or(z.literal('')),
  cardType: z.enum(['debit', 'credit']).optional(),
});

function buildFacturapiPayload({ invoice, shop, customer, cardType }) {
  let effectiveCardType = cardType;
  if (!effectiveCardType && invoice.paymentDetails) {
    try {
      const pd = typeof invoice.paymentDetails === 'string' ? JSON.parse(invoice.paymentDetails) : invoice.paymentDetails;
      if (pd?.cardType === 'credit' || pd?.cardType === 'debit') effectiveCardType = pd.cardType;
    } catch {}
  }
  effectiveCardType = effectiveCardType || 'debit';
  // InvoiceItem.total includes tax and order discounts. Allocate the final
  // receipt total by cumulative cents so rounding across lines never changes it.
  const sumLines = invoice.items.reduce((sum, item) => sum + Math.round(Number(item.total) * 100), 0);
  const ticketCents = Math.round(invoice.totalAmount * 100);
  const taxIncluded = shop.cfdiTaxIncluded !== false;
  if (!Number.isSafeInteger(sumLines) || !Number.isSafeInteger(ticketCents) || sumLines <= 0 || ticketCents <= 0) {
    throw httpError('El ticket no tiene conceptos facturables.', 400);
  }
  let grossCents = 0;
  let allocatedCents = 0;
  const items = invoice.items.map((it) => {
    grossCents += Math.round(Number(it.total) * 100);
    const nextAllocation = Math.round(ticketCents * (grossCents / sumLines));
    const lineTotal = (nextAllocation - allocatedCents) / 100;
    allocatedCents = nextAllocation;
    const qty = Number(it.quantity);
    const hsn = String(it.product?.hsn || '').trim();
    const productKey = /^\d{8}$/.test(hsn) ? hsn : shop.cfdiDefaultProductKey || '50192100';
    const unitKey = UNIT_TO_SAT[String(it.unit || '').toUpperCase()] || shop.cfdiDefaultUnitKey || 'H87';
    const ratePct = Number(it.taxRate) > 0 ? Number(it.taxRate) : shop.gstEnabled ? 0 : Number(shop.cfdiDefaultTaxRate || 0);
    const rate = Math.round((ratePct / 100 + Number.EPSILON) * 10000) / 10000;
    const price = lineTotal / qty / (taxIncluded ? 1 : 1 + rate);
    const unitPrice = Math.round((price + Number.EPSILON) * 1_000_000) / 1_000_000;

    return {
      quantity: qty,
      product: {
        description: String(it.name || 'Producto').slice(0, 1000),
        product_key: productKey,
        unit_key: unitKey,
        price: unitPrice,
        tax_included: taxIncluded,
        taxes: [{ type: 'IVA', rate }],
      },
    };
  });

  return {
    type: 'I',
    customer: {
      legal_name: customer.legalName.toUpperCase(),
      tax_id: customer.rfc.toUpperCase(),
      tax_system: customer.taxSystem,
      ...(customer.email ? { email: customer.email } : {}),
      address: { zip: customer.zip },
    },
    use: customer.use,
    payment_form: mapPaymentForm(invoice.paymentMethod, effectiveCardType),
    payment_method: 'PUE',
    ...(shop.cfdiSeries ? { series: shop.cfdiSeries } : {}),
    external_id: invoice.invoiceNumber,
    items,
  };
}

async function issueCfdiForTicket(body, fetchImpl = fetch) {
  const parsed = issueSchema.safeParse(body);
  if (!parsed.success) {
    const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw httpError(first || 'Revisa tus datos fiscales.', 400);
  }
  const input = parsed.data;
  const { invoice, shop } = await findAndValidateTicket({
    billingCode: input.billingCode,
    total: input.total,
  });

  if (invoice.cfdiId) {
    return {
      alreadyInvoiced: true,
      invoice: serializePublicInvoice(invoice, shop),
    };
  }

  const apiKey = configuredKey(shop);
  if (!shop.cfdiEnabled || !apiKey) {
    throw httpError(
      'El portal de autofacturación aún no está conectado con Facturapi. Configura tu Secret Key en Configuración → Facturación (Facturapi).',
      503
    );
  }

  const payload = buildFacturapiPayload({ invoice, shop, customer: input, cardType: input.cardType });
  payload.idempotency_key = `pos-self-${normalizeBillingCode(invoice.billingCode)}`;
  payload.external_id = payload.idempotency_key;
  let cfdi;
  try {
    cfdi = await facturapiRequest(apiKey, 'POST', '/invoices', payload, fetchImpl);
  } catch (err) {
    if (err.providerCode !== 'idempotency_key_in_use') throw err;
    const search = new URLSearchParams({ external_id: payload.external_id, limit: '2' });
    const result = await facturapiRequest(apiKey, 'GET', `/invoices?${search}`, undefined, fetchImpl);
    if (result.data?.length !== 1) throw httpError('La factura todavía se está procesando. Intenta de nuevo.', 409);
    [cfdi] = result.data;
    if (cfdi.customer?.tax_id !== input.rfc || round2(cfdi.total) !== round2(invoice.totalAmount)) {
      throw httpError('La factura ya fue procesada con otros datos fiscales.', 409);
    }
    input.legalName = cfdi.customer.legal_name;
    input.zip = cfdi.customer.address.zip;
    input.taxSystem = cfdi.customer.tax_system;
    input.use = cfdi.use;
  }

  const folio = [cfdi.series, cfdi.folio_number].filter((v) => v !== undefined && v !== null && v !== '').join('-') || String(cfdi.folio_number || '');
  let updated = invoice;
  if (!invoice.supabaseSaleId) {
    updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        cfdiId: cfdi.id,
        cfdiUuid: cfdi.uuid || null,
        cfdiStatus: cfdi.status || 'valid',
        cfdiFolio: folio || null,
        cfdiCustomerRfc: input.rfc,
        cfdiCustomerName: input.legalName.toUpperCase(),
        cfdiUse: input.use,
        cfdiIssuedAt: new Date(),
      },
      include: { items: true },
    });
  } else {
    updated = {
      ...invoice,
      cfdiId: cfdi.id,
      cfdiUuid: cfdi.uuid || null,
      cfdiStatus: cfdi.status || 'valid',
      cfdiFolio: folio || null,
      cfdiCustomerRfc: input.rfc,
      cfdiCustomerName: input.legalName.toUpperCase(),
      cfdiUse: input.use,
      cfdiIssuedAt: new Date(),
    };
  }

  const stored = await supabaseSync.syncStampedCfdiToSupabase({
      invoiceCode: formatBillingCode(invoice.billingCode),
      supabaseSaleId: invoice.supabaseSaleId || null,
      facturapiId: cfdi.id,
      cfdiUuid: cfdi.uuid || null,
      rfc: input.rfc,
      legalName: input.legalName.toUpperCase(),
      zipCode: input.zip,
      taxSystem: input.taxSystem,
      cfdiUse: input.use,
      email: input.email || null,
      paymentForm: cfdi.payment_form || payload.payment_form,
      total: invoice.totalAmount,
    });
  if (invoice.supabaseSaleId && !stored.synced) {
    throw httpError('La factura se emitió y su registro sigue pendiente. Intenta de nuevo.', 503);
  }

  if (input.email && cfdi.id) {
    facturapiRequest(apiKey, 'POST', `/invoices/${encodeURIComponent(cfdi.id)}/email`, { email: input.email }, fetchImpl).catch(
      (err) => console.warn('facturapi email dispatch warning:', err.message)
    );
  }

  return {
    alreadyInvoiced: false,
    invoice: serializePublicInvoice(updated, shop),
  };
}

async function downloadCfdiFile({ billingCode, total, format }, fetchImpl = fetch) {
  if (!['pdf', 'xml', 'zip'].includes(format)) {
    throw httpError('Formato inválido (usa pdf, xml o zip).', 400);
  }
  const { invoice, shop } = await findAndValidateTicket({ billingCode, total, forDownload: true });
  if (!invoice.cfdiId) {
    throw httpError('Este ticket aún no ha sido facturado.', 404);
  }
  const apiKey = configuredKey(shop);
  if (!apiKey) {
    throw httpError('Falta la clave de Facturapi para descargar el archivo.', 503);
  }
  const res = await facturapiRequest(
    apiKey,
    'GET',
    `/invoices/${encodeURIComponent(invoice.cfdiId)}/${format}`,
    undefined,
    fetchImpl
  );
  const buffer = Buffer.from(await res.arrayBuffer());
  const baseName = invoice.cfdiUuid || invoice.cfdiFolio || invoice.invoiceNumber;
  const contentType =
    format === 'pdf' ? 'application/pdf' : format === 'xml' ? 'application/xml; charset=utf-8' : 'application/zip';
  return {
    buffer,
    filename: `factura-${baseName}.${format}`,
    contentType,
  };
}

async function resendCfdiEmail({ billingCode, total, email }, fetchImpl = fetch) {
  const emailParsed = z.string().trim().email('Ingresa un correo válido.').safeParse(email);
  if (!emailParsed.success) throw httpError('Ingresa un correo electrónico válido.', 400);

  const { invoice, shop } = await findAndValidateTicket({ billingCode, total, forDownload: true });
  if (!invoice.cfdiId) throw httpError('Este ticket aún no ha sido facturado.', 404);
  const apiKey = configuredKey(shop);
  if (!apiKey) throw httpError('Falta la clave de Facturapi.', 503);

  await facturapiRequest(
    apiKey,
    'POST',
    `/invoices/${encodeURIComponent(invoice.cfdiId)}/email`,
    { email: emailParsed.data },
    fetchImpl
  );
  return { ok: true };
}

module.exports = {
  FACTURAPI_BASE,
  TAX_SYSTEMS,
  CFDI_USES,
  UNIT_TO_SAT,
  generateBillingCode,
  normalizeBillingCode,
  formatBillingCode,
  mapPaymentForm,
  createUniqueBillingCode,
  getFacturapiSettings,
  saveFacturapiSettings,
  testConnection,
  listStampedInvoices,
  buildFacturapiPayload,
  lookupTicketForBilling,
  issueCfdiForTicket,
  downloadCfdiFile,
  resendCfdiEmail,
};
