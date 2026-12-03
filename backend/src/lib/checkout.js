const { z } = require('zod');
const prisma = require('./prisma');
const { computeSale, round2 } = require('./pricing');
const { notifyStockChange } = require('./webhooks');
const { validateSerial, normalizeSerial, addMonths } = require('./serials');
const { qtySchema } = require('./qty');
const { hasPerm } = require('../middleware/auth');
const { parseRates } = require('./fx');
const terminal = require('./terminal');
const { env } = require('../config/env');
const verifactu = require('./verifactu/service');
const { createUniqueBillingCode } = require('./facturapi');
const supabaseSync = require('./supabase');

const { getSettings } = require('./settings');
const { lacksStock, quantityByProduct } = require('./stock');
const { netOfSale, allocateTender } = require('./settlement');
const { httpError } = require('./http');
const checkoutSchema = z
  .object({
    customerName: z.string().trim().max(200).optional().or(z.literal('')),
    customerPhone: z.string().trim().max(30).optional().or(z.literal('')),
    items: z
      .array(
        z.object({
          productId: z.number().int().positive(),
          quantity: qtySchema,
          // IMEI / serial numbers for serial-tracked products — exactly
          // `quantity` of them, each an in-stock unit of that product.
          serials: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
        })
      )
      .default([]),
    discountType: z.enum(['percent', 'amount']).nullish(),
    discountValue: z.number().min(0).default(0),
    pointsRedeemed: z.number().int().min(0).default(0),
    paymentMethod: z.enum(['CASH', 'UPI', 'CARD']).default('CASH'),
    amountPaid: z.number().min(0).default(0),
    // Old outstanding due the customer chooses to clear as part of this bill.
    // Added on top of the goods total for what the cashier collects.
    duePaid: z.number().min(0).default(0),
    // Items being returned on this bill, grouped by the original invoice they
    // were sold on. refundAmount is optional per line (defaults to the price
    // originally charged for that quantity) so the cashier can refund less.
    returns: z
      .array(
        z.object({
          invoiceId: z.number().int().positive(),
          items: z
            .array(
              z.object({
                invoiceItemId: z.number().int().positive(),
                quantity: qtySchema,
                refundAmount: z.number().min(0).optional(),
                // Required for serial-tracked items: which sold units come back.
                serials: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
              })
            )
            .min(1),
        })
      )
      .default([]),
    // How to settle a refund that exceeds the purchase: pay it out in cash or
    // keep it as reusable store credit on the customer.
    refundMode: z.enum(['CASH', 'CREDIT']).default('CASH'),
    // Existing store credit the customer spends on this bill.
    creditApplied: z.number().min(0).default(0),
    // Idempotency key for API/webhook bills — the same ref never bills twice.
    externalRef: z.string().trim().min(1).max(120).optional(),
    customerGstin: z.string().trim().toUpperCase().regex(/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/, 'El RFC debe tener 12 o 13 caracteres válidos').optional().or(z.literal('')),
    // Multi-currency: the currency the customer pays in. The RATE is always
    // taken from the server's own table, never from the client.
    payCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
    // Card terminal: id of a payment the reader reports as completed. The
    // server re-verifies it with the provider before trusting it.
    terminalPaymentId: z.string().trim().max(100).optional(),
    // Deferred terminal payment (Mercado Pago Point Smart 2 PDV mode):
    // creates the invoice in 'pending' status until webhook/polling confirms payment.
    pending: z.boolean().default(false),
    mpOrderId: z.string().trim().max(120).optional(),
    paymentDetails: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((d) => d.items.length > 0 || d.returns.length > 0 || d.duePaid > 0, {
    message: 'Add an item to sell, a return, or a previous due to collect',
  })
  .refine(
    (d) => {
      const ids = d.returns.flatMap((g) => g.items.map((l) => l.invoiceItemId));
      return new Set(ids).size === ids.length;
    },
    { message: 'Each invoice line may appear only once in the returns' }
  );


async function nextInvoiceNumber(tx) {
  const count = await tx.invoice.count();
  const year = new Date().getFullYear();
  return `INV-${year}-${String(count + 1).padStart(5, '0')}`;
}

/**
 * Finalizes a sale. Every money figure is computed server-side from the
 * catalog and settings; the caller only supplies product ids, quantities and
 * intent. Used by the POS route, the External API and MCP so all three share
 * one set of rules. ctx = { source, apiKeyId, cashierName }.
 * Throws errors carrying `.status`.
 */
async function performCheckout(body, ctx = {}) {
  // Concurrent checkouts can compute the same invoice number (count + 1) or
  // race on the same externalRef: both end in a unique-constraint error with
  // the loser fully rolled back. Retry the number clash; answer an
  // externalRef clash with the bill that won.
  for (let attempt = 0; ; attempt++) {
    try {
      return await performCheckoutOnce(body, ctx);
    } catch (e) {
      if (e?.code !== 'P2002') throw e;
      if (ctx.apiKeyId && body.externalRef && /externalRef/.test(JSON.stringify(e.meta ?? {}))) {
        const prior = await prisma.invoice.findUnique({
          where: { apiKeyId_externalRef: { apiKeyId: ctx.apiKeyId, externalRef: body.externalRef } },
          include: { items: true },
        });
        if (prior) return { invoice: prior, deduplicated: true };
      }
      if (attempt >= 3) throw e;
    }
  }
}

// Validates every line returned on this bill against its ORIGINAL invoice:
// the item must belong to that invoice and the quantity can't exceed what's
// still returnable (sold minus already returned). The refund defaults to what
// was originally charged for that quantity and can only be lowered, never
// raised above it — you can't refund more than the customer paid.
async function collectReturns(tx, returns) {
  let returnValue = 0;
  const restock = new Map();
  const returnRecords = [];
  const returnSerials = [];
  for (const grp of returns) {
    const original = await tx.invoice.findUnique({ where: { id: grp.invoiceId }, include: { items: true } });
    if (!original) throw httpError(`No se encontró el ticket ${grp.invoiceId} para devolución`, 404);
    const itemMap = new Map(original.items.map((it) => [it.id, it]));
    const lines = [];
    let groupRefund = 0;
    for (const rl of grp.items) {
      const invItem = itemMap.get(rl.invoiceItemId);
      if (!invItem) throw httpError('No se encontró el artículo en ese ticket', 404);
      const already = await tx.returnItem.aggregate({
        where: { invoiceItemId: invItem.id },
        _sum: { quantity: true },
      });
      const returnable = invItem.quantity - (already._sum.quantity || 0);
      if (rl.quantity > returnable + 1e-9) {
        throw httpError(`Solo se pueden devolver ${returnable} de “${invItem.name}”`, 409);
      }
      const maxRefund = round2((invItem.total / invItem.quantity) * rl.quantity);
      const refund = rl.refundAmount != null ? round2(Math.min(Math.max(0, rl.refundAmount), maxRefund)) : maxRefund;
      groupRefund = round2(groupRefund + refund);
      returnValue = round2(returnValue + refund);
      restock.set(invItem.productId, (restock.get(invItem.productId) || 0) + rl.quantity);
      // If IMEIs were recorded on this line, the return must say which ones come back.
      const soldUnits = await tx.serialUnit.findMany({ where: { invoiceItemId: invItem.id, status: 'SOLD' } });
      if (soldUnits.length > 0) {
        const sers = new Set((rl.serials || []).map(normalizeSerial));
        const back = soldUnits.filter((u) => sers.has(u.serial));
        if (sers.size !== rl.quantity || back.length !== sers.size) {
          throw httpError(`Devolución de “${invItem.name}”: ingresa los ${rl.quantity} IMEI / números de serie que regresan (de este ticket)`, 400);
        }
        returnSerials.push(...back.map((u) => ({ id: u.id, invoiceId: original.id })));
      }
      lines.push({
        invoiceItemId: invItem.id,
        productId: invItem.productId,
        name: invItem.name,
        quantity: rl.quantity,
        refundAmount: refund,
      });
    }
    returnRecords.push({ invoiceId: original.id, customerId: original.customerId, groupRefund, lines, originalItems: original.items });
  }
  return { returnValue, restock, returnRecords, returnSerials };
}

// Loads the products being sold and refuses a line the shop can't cover.
async function loadSaleLines(tx, settings, items) {
  const productIds = items.map((i) => i.productId);
  const products = await tx.product.findMany({ where: { id: { in: productIds } } });
  const productMap = new Map(products.map((p) => [p.id, p]));

  const wanted = quantityByProduct(items);
  const lines = [];
  for (const item of items) {
    const product = productMap.get(item.productId);
    if (!product) throw httpError(`Producto ${item.productId} no encontrado`, 404);
    if (lacksStock(settings, product.stock, wanted.get(product.id))) {
      throw httpError(`Stock insuficiente para “${product.name}” (disponible: ${product.stock}, solicitado: ${wanted.get(product.id)})`, 409);
    }
    lines.push({ product, quantity: item.quantity });
  }
  return lines;
}

async function planSerials(tx, settings, items, lines) {
  // IMEI / serial numbers are captured at the moment of SALE only (never
  // pre-registered in stock), and only when the shop switched the feature
  // on and the product is flagged. A unit can be sold once; it can be sold
  // again only after it was returned.
  const tracking = Boolean(settings.serialTracking);
  const serialPlan = []; // [{ lineIndex, serials, existing: Map(serial -> unit) }]
  const seenSerials = new Set();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const product = lines[i].product;
    if (!tracking) continue; // feature off: serials are ignored, the product sells like any other
    if (!product.trackSerial) {
      if (item.serials?.length) throw httpError(`“${product.name}” no usa números de serie / IMEI`, 400);
      continue;
    }
    const wanted = (item.serials || []).map((s) => {
      const v = validateSerial(s);
      if (!v.ok) throw httpError(v.error, 400);
      return v.serial;
    });
    if (wanted.length !== item.quantity) {
      throw httpError(`“${product.name}” requiere ${item.quantity} IMEI / número(s) de serie, se recibieron ${wanted.length}`, 400);
    }
    for (const s of wanted) {
      if (seenSerials.has(s)) throw httpError(`El IMEI / serie ${s} aparece repetido en este ticket`, 400);
      seenSerials.add(s);
    }
    const units = await tx.serialUnit.findMany({ where: { serial: { in: wanted } }, include: { invoiceItem: { select: { invoice: { select: { invoiceNumber: true } } } } } });
    const existing = new Map(units.map((u) => [u.serial, u]));
    for (const s of wanted) {
      const u = existing.get(s);
      if (!u) continue;
      if (u.status === 'SOLD') {
        throw httpError(`El IMEI / serie ${s} ya fue vendido${u.invoiceItem ? ` en ${u.invoiceItem.invoice.invoiceNumber}` : ''} — devuélvelo primero`, 409);
      }
      if (u.productId !== product.id) throw httpError(`El IMEI / serie ${s} pertenece a otro producto`, 409);
    }
    serialPlan.push({ lineIndex: i, serials: wanted, existing });
  }
  return serialPlan;
}

async function resolveCustomer(tx, body, settings) {
  // Resolve customer (needed for loyalty). Match by phone; create if new
  // and a name was given. Cap redeemable points at the customer's balance.
  let customer = null;
  if (body.customerPhone) {
    customer = await tx.customer.findUnique({ where: { phone: body.customerPhone } });
    if (!customer && body.customerName) {
      customer = await tx.customer.create({
        data: { name: body.customerName, phone: body.customerPhone },
      });
    }
  }

  let pointsRedeemed = body.pointsRedeemed;
  if (!settings.loyaltyEnabled || !customer) pointsRedeemed = 0;
  if (customer && pointsRedeemed > customer.loyaltyPoints) pointsRedeemed = customer.loyaltyPoints;
  return { customer, pointsRedeemed };
}

function assertDiscountAllowed(user, computed) {
  // Granular rights: a manual discount needs the 'discount' right and is
  // capped at the cashier's own limit (% of the pre-discount subtotal).
  if (user && computed.discountAmount > 0) {
    if (!hasPerm(user, 'discount')) {
      throw Object.assign(new Error('No tienes permiso para aplicar descuentos'), { status: 403, code: 'PERMISSION_DENIED' });
    }
    const cap = user.role === 'admin' ? null : user.maxDiscountPercent;
    if (cap != null && computed.subtotal > 0 && (computed.discountAmount / computed.subtotal) * 100 > cap + 1e-9) {
      throw Object.assign(new Error(`Tu límite de descuento es ${cap}% del ticket`), { status: 403, code: 'DISCOUNT_LIMIT' });
    }
  }
}

// The units sold on this bill become SOLD (with their warranty clock) and the
// units returned on it become RETURNED, each with an audit event.
async function recordSerialMovements(tx, { serialPlan, returnSerials, lines, created, invoiceNumber }) {
  const soldAt = new Date();
  for (const plan of serialPlan) {
    const invItem = created.items[plan.lineIndex];
    const months = lines[plan.lineIndex].product.warrantyMonths || 0;
    const warrantyEndsAt = months > 0 ? addMonths(soldAt, months) : null;
    for (const serial of plan.serials) {
      const prev = plan.existing.get(serial);
      const unit = prev
        ? await tx.serialUnit.update({ where: { id: prev.id }, data: { status: 'SOLD', invoiceItemId: invItem.id, soldAt, warrantyEndsAt } })
        : await tx.serialUnit.create({ data: { productId: lines[plan.lineIndex].product.id, serial, status: 'SOLD', invoiceItemId: invItem.id, soldAt, warrantyEndsAt } });
      await tx.serialEvent.create({ data: { serialId: unit.id, type: 'SOLD', invoiceId: created.id, note: invoiceNumber } });
    }
  }
  for (const rs of returnSerials) {
    await tx.serialUnit.update({ where: { id: rs.id }, data: { status: 'RETURNED' } });
    await tx.serialEvent.create({ data: { serialId: rs.id, type: 'RETURNED', invoiceId: rs.invoiceId, note: invoiceNumber } });
  }
}

// Persists the returns taken on this bill (audit trail + fiscal record).
async function persistReturns(tx, { returnRecords, refundValue, refundMode, invoiceNumber, settings }) {
  for (const rr of returnRecords) {
    const createdReturn = await tx.return.create({
      data: {
        invoiceId: rr.invoiceId,
        customerId: rr.customerId,
        totalRefund: rr.groupRefund,
        refundMethod: refundValue > 0 ? refundMode : 'BILL_OFFSET',
        note: `Bill ${invoiceNumber}`,
        items: { create: rr.lines },
      },
      include: { items: true },
    });
    await verifactu.recordReturn(tx, settings, createdReturn, rr.originalItems);
  }
}

// Returned units go back on the shelf; sold units come off it.
async function moveStock(tx, { sold, restock }) {
  for (const [productId, qty] of restock) {
    await tx.product.update({ where: { id: productId }, data: { stock: { increment: qty } } });
  }
  for (const item of sold) {
    await tx.product.update({ where: { id: item.productId }, data: { stock: { decrement: item.quantity } } });
  }
}

// Running balances the POS reads back on the customer's next visit.
async function updateCustomerBalances(tx, { customer, computed, dueAmount, previousDuePaid, refundMode, refundValue, creditApplied }) {
  // totalDue (adeudo del cliente) and creditBalance are the running balances the
  // POS reads back on the customer's next visit. They used to be kept
  // with Prisma `increment`, which performs the addition inside SQLite's
  // REAL (float) column — so tiny binary rounding residue accumulated
  // across many bills and a fully-paid customer could keep showing e.g.
  // Mex$ 0.00…03 still owing that never cleared, and reappeared on the
  // next bill. Compute the new balances in JS and round to cents so the
  // stored value is always clean (round2 collapses sub-cent noise to
  // exactly 0). Safe read-modify-write: we're inside the checkout
  // $transaction and already hold this customer row.
  const newTotalDue = round2(customer.totalDue + dueAmount - previousDuePaid);
  const creditDelta = (refundMode === 'CREDIT' ? refundValue : 0) - creditApplied;
  const newCredit = round2(customer.creditBalance + creditDelta);
  await tx.customer.update({
    where: { id: customer.id },
    data: {
      loyaltyPoints: { increment: computed.pointsEarned - computed.pointsRedeemed },
      totalSpent: round2(customer.totalSpent + computed.totalAmount),
      totalDue: newTotalDue,
      creditBalance: newCredit,
      visits: { increment: 1 },
    },
  });
}

function safeParseJson(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function performCheckoutOnce(body, ctx = {}) {
  // Idempotent API bills: a retry with the same (apiKey, externalRef)
  // returns the invoice already created instead of billing twice.
  if (ctx.apiKeyId && body.externalRef) {
    const prior = await prisma.invoice.findUnique({
      where: { apiKeyId_externalRef: { apiKeyId: ctx.apiKeyId, externalRef: body.externalRef } },
      include: { items: true },
    });
    if (prior) return { invoice: prior, deduplicated: true };
  }

  // Card terminal payment: confirmed with the provider BEFORE the DB
  // transaction (a network call must never run while holding SQLite's write
  // lock). The amount is compared to the computed payable inside it.
  let verifiedTerminal = null;
  if (body.terminalPaymentId) {
    if (await prisma.invoice.findFirst({ where: { paymentRef: body.terminalPaymentId }, select: { id: true } })) {
      throw httpError('Ese pago con tarjeta ya fue usado en otro ticket', 409);
    }
    const st = await terminal.getStatus(body.terminalPaymentId);
    if (st.status !== 'PAID') throw httpError(`El pago con tarjeta no se completó (${st.status})`, 402);
    verifiedTerminal = { id: body.terminalPaymentId, amount: st.amount };
  }

  {
    const result = await prisma.$transaction(async (tx) => {
      const settings = await getSettings(tx);
      if (!settings) throw httpError('La configuración del negocio aún no está lista', 400);

      const lines = await loadSaleLines(tx, settings, body.items);

      const serialPlan = await planSerials(tx, settings, body.items, lines);

      const { customer, pointsRedeemed } = await resolveCustomer(tx, body, settings);

      const computed = computeSale(lines, {
        discountType: body.discountType || null,
        discountValue: body.discountValue,
        pointsRedeemed,
        settings,
      });

      const saleTotal = computed.totalAmount;

      assertDiscountAllowed(ctx.user, computed);

      const { returnValue, restock, returnRecords, returnSerials } = await collectReturns(tx, body.returns);

      // --- Store credit the customer spends on this bill -------------------
      // Capped at the balance AND at what's still owed after returns, so
      // credit only ever reduces the payable — it can never be cashed out by
      // "spending" more of it than the purchase is worth.
      let creditApplied = 0;
      if (body.creditApplied > 0) {
        if (!customer) throw httpError('Se requiere un cliente para usar saldo a favor', 400);
        creditApplied = round2(Math.min(body.creditApplied, customer.creditBalance, Math.max(0, saleTotal - returnValue)));
      }

      // Net the returns and any spent credit against the sale. A positive net
      // is what the customer still pays; a negative net is money owed back.
      const { payable, grossRefund } = netOfSale({ saleTotal, returnValue, creditApplied });
      let refundMode = null;
      if (grossRefund > 0) {
        refundMode = body.refundMode;
        if (refundMode === 'CREDIT' && !customer) {
          throw httpError('Se requiere un cliente para abonar el reembolso como saldo a favor', 400);
        }
      }

      // Old due the customer wants cleared on this bill, capped at what they
      // actually owe (never raised by anything the client sends).
      let duePaidIntent = 0;
      if (body.duePaid > 0) {
        if (!customer) {
          throw httpError('Se requiere un cliente (con teléfono) para liquidar un adeudo anterior', 400);
        }
        duePaidIntent = round2(Math.min(body.duePaid, customer.totalDue));
      }

      if (verifiedTerminal && verifiedTerminal.amount + 0.005 < payable) {
        throw httpError(`El pago con tarjeta (${verifiedTerminal.amount}) es menor al total (${payable})`, 402);
      }
      const paymentMethod = verifiedTerminal ? 'CARD' : body.paymentMethod;
      const tenderedCash = paymentMethod === 'CASH' ? body.amountPaid : payable + duePaidIntent;
      const { amountPaid, previousDuePaid, changeDue, refundValue, dueAmount } = allocateTender({ payable, grossRefund, duePaidIntent, tenderedCash });

      // Foreign-currency tender: record what the customer handed over in
      // their currency at the server's own rate.
      let fxFields = {};
      if (body.payCurrency && body.payCurrency !== settings.currencyCode) {
        const rate = parseRates(settings)[body.payCurrency];
        if (!rate) throw httpError(`No hay tipo de cambio configurado para ${body.payCurrency}`, 400);
        fxFields = { payCurrency: body.payCurrency, payRate: rate, payAmount: round2(amountPaid / rate) };
      }
      // Paying short of the net payable becomes a new due — needs a customer.
      if (dueAmount > 0 && !customer) {
        throw Object.assign(
          new Error('Se requiere un cliente (con teléfono) para registrar un adeudo o pago parcial'),
          { status: 400 }
        );
      }

      const openShift = ctx.user ? await tx.shift.findFirst({ where: { userId: ctx.user.id, closedAt: null }, select: { id: true } }) : null;
      if (env.APP_MODE === 'store_local' && env.BRANCH_CODE && ctx.user?.role === 'cashier' && !openShift) {
        throw httpError('Abre un turno de caja antes de cobrar.', 409);
      }
      const isPending = Boolean(body.pending);
      if (isPending && (body.returns.length > 0 || body.duePaid > 0 || body.creditApplied > 0)) {
        throw httpError('Los cobros pendientes en terminal no admiten devoluciones ni abonos en el mismo ticket', 400);
      }
      const initialDetails = {
        ...(body.paymentDetails || {}),
        ...(paymentMethod === 'CASH'
          ? { received: round2(body.amountPaid || amountPaid), change: changeDue }
          : {}),
      };
      const serializedDetails = Object.keys(initialDetails).length > 0 ? JSON.stringify(initialDetails) : null;
      const [invoiceNumber, billingCode] = await Promise.all([nextInvoiceNumber(tx), createUniqueBillingCode(tx)]);
      const created = await tx.invoice.create({
        data: {
          invoiceNumber,
          billingCode,
          status: isPending ? 'pending' : 'completed',
          customerId: customer?.id ?? null,
          customerName: body.customerName || customer?.name || 'Público en general',
          customerPhone: body.customerPhone || null,
          subtotal: computed.subtotal,
          discountType: computed.discountType,
          discountValue: computed.discountValue,
          discountAmount: computed.discountAmount,
          taxAmount: computed.taxAmount,
          loyaltyDiscount: computed.loyaltyDiscount,
          totalAmount: computed.totalAmount,
          paymentMethod,
          paymentRef: verifiedTerminal?.id ?? null,
          paymentDetails: serializedDetails,
          mpOrderId: body.mpOrderId ?? null,
          customerGstin: body.customerGstin || null,
          ...fxFields,
          amountPaid,
          changeDue,
          dueAmount,
          previousDuePaid,
          returnValue,
          creditApplied,
          refundValue,
          refundMode,
          pointsRedeemed: computed.pointsRedeemed,
          pointsEarned: computed.pointsEarned,
          source: ctx.source || 'POS',
          externalRef: body.externalRef ?? null,
          apiKeyId: ctx.apiKeyId ?? null,
          cashierName: ctx.cashierName ?? null,
          shiftId: openShift?.id ?? null,
          items: { create: computed.items.map((it, i) => ({ ...it, warrantyMonths: lines[i].product.warrantyMonths || 0, costPrice: lines[i].product.purchasePrice || 0 })) },
        },
        include: { items: true },
      });

      if (isPending) {
        return { created, restockProductIds: [], pending: true };
      }

      // Spain VERI*FACTU: the sale's fiscal record is written in this same transaction, so a bill is never issued
      // without it (and a failure to produce it rolls the whole bill back).
      await verifactu.recordSale(tx, settings, created);

      await recordSerialMovements(tx, { serialPlan, returnSerials, lines, created, invoiceNumber });

      if (previousDuePaid > 0) {
        await tx.customerDuePayment.create({
          data: { customerId: customer.id, amount: previousDuePaid, note: `Bill ${invoiceNumber}` },
        });
      }

      await persistReturns(tx, { returnRecords, refundValue, refundMode, invoiceNumber, settings });
      await moveStock(tx, { sold: body.items, restock });

      if (customer) {
        await updateCustomerBalances(tx, { customer, computed, dueAmount, previousDuePaid, refundMode, refundValue, creditApplied });
      }

      return { created, restockProductIds: [...restock.keys()], pending: false };
    });

    const { created: invoice, restockProductIds, pending } = result;
    supabaseSync.syncSaleToSupabase(invoice, { prisma }).catch(() => {});
    if (pending) {
      return { invoice, deduplicated: false };
    }

    // Linked storefront webhooks (stock changed) — outside the transaction and
    // never awaited; see lib/webhooks.js.
    const touched = [...new Set([...body.items.map((i) => i.productId), ...restockProductIds])];
    if (touched.length > 0) {
      prisma.product
        .findMany({ where: { id: { in: touched }, sku: { not: null } } })
        .then((products) => notifyStockChange(products.map((p) => ({ sku: p.sku, stock: p.stock }))))
        .catch((err) => console.error('post-checkout stock webhook lookup failed', err));
    }
    return { invoice, deduplicated: false };
  }
}

/**
 * Atomically promotes a pending Point Smart 2 sale to `completed`,
 * applying stock deductions, customer balances and fiscal records once.
 */
async function finalizePendingInvoice(invoiceId, { mpPaymentId = null, paymentDetailsPatch = null } = {}) {
  const id = Number(invoiceId);
  if (!Number.isInteger(id) || id <= 0) throw httpError('ID de venta inválido', 400);

  const outcome = await prisma.$transaction(async (tx) => {
    const existing = await tx.invoice.findUnique({ where: { id }, include: { items: true } });
    if (!existing) throw httpError(`Venta ${id} no encontrada`, 404);
    if (existing.status === 'completed') {
      if (mpPaymentId || paymentDetailsPatch) {
        const mergedDetails = { ...safeParseJson(existing.paymentDetails), ...(paymentDetailsPatch || {}) };
        const updated = await tx.invoice.update({
          where: { id },
          data: {
            ...(mpPaymentId && !existing.mpPaymentId ? { mpPaymentId: String(mpPaymentId) } : {}),
            ...(paymentDetailsPatch ? { paymentDetails: JSON.stringify(mergedDetails) } : {}),
          },
          include: { items: true },
        });
        return { invoice: updated, transitioned: false };
      }
      return { invoice: existing, transitioned: false };
    }
    if (existing.status !== 'pending') {
      throw httpError(`La venta ${existing.invoiceNumber} está en estado ${existing.status}`, 409);
    }

    const mergedDetails = { ...safeParseJson(existing.paymentDetails), ...(paymentDetailsPatch || {}) };
    const claim = await tx.invoice.updateMany({
      where: { id, status: 'pending' },
      data: {
        status: 'completed',
        ...(mpPaymentId ? { mpPaymentId: String(mpPaymentId), paymentRef: String(mpPaymentId) } : {}),
        ...(Object.keys(mergedDetails).length > 0 ? { paymentDetails: JSON.stringify(mergedDetails) } : {}),
      },
    });
    if (claim.count === 0) {
      const raced = await tx.invoice.findUnique({ where: { id }, include: { items: true } });
      return { invoice: raced, transitioned: false };
    }

    const updated = await tx.invoice.findUnique({ where: { id }, include: { items: true } });
    const settings = await getSettings(tx);
    await verifactu.recordSale(tx, settings, updated);

    const sold = updated.items.map((it) => ({ productId: it.productId, quantity: it.quantity }));
    await moveStock(tx, { sold, restock: new Map() });

    if (updated.customerId) {
      const customer = await tx.customer.findUnique({ where: { id: updated.customerId } });
      if (customer) {
        await updateCustomerBalances(tx, {
          customer,
          computed: {
            pointsEarned: updated.pointsEarned,
            pointsRedeemed: updated.pointsRedeemed,
            totalAmount: updated.totalAmount,
          },
          dueAmount: updated.dueAmount,
          previousDuePaid: updated.previousDuePaid,
          refundMode: updated.refundMode,
          refundValue: updated.refundValue,
          creditApplied: updated.creditApplied,
        });
      }
    }
    return { invoice: updated, transitioned: true };
  });

  if (outcome.transitioned && outcome.invoice.items.length > 0) {
    const touched = [...new Set(outcome.invoice.items.map((i) => i.productId))];
    prisma.product
      .findMany({ where: { id: { in: touched }, sku: { not: null } } })
      .then((products) => notifyStockChange(products.map((p) => ({ sku: p.sku, stock: p.stock }))))
      .catch((err) => console.error('post-finalize stock webhook lookup failed', err));
  }

  if (outcome.invoice) {
    supabaseSync.syncSaleToSupabase(outcome.invoice, { prisma }).catch(() => {});
  }
  return outcome;
}

/**
 * Cancels a still-pending Point Smart 2 sale without affecting stock or totals.
 */
async function cancelPendingInvoice(invoiceId) {
  const id = Number(invoiceId);
  if (!Number.isInteger(id) || id <= 0) throw httpError('ID de venta inválido', 400);
  const existing = await prisma.invoice.findUnique({ where: { id } });
  if (!existing) throw httpError(`Venta ${id} no encontrada`, 404);
  if (existing.status !== 'pending') return existing;
  const cancelled = await prisma.invoice.update({ where: { id }, data: { status: 'cancelled' }, include: { items: true } });
  supabaseSync.syncSaleToSupabase(cancelled, { prisma }).catch(() => {});
  return cancelled;
}

module.exports = { checkoutSchema, performCheckout, finalizePendingInvoice, cancelPendingInvoice, safeParseJson };
