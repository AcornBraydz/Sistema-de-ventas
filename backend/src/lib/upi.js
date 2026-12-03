// Payment transfer QR payload for Mexico (SPEI CLABE / payment link).
// If the shop configures an https:// link (e.g. Mercado Pago, Clip or CoDi),
// the QR opens that URL; otherwise it encodes the structured SPEI transfer data
// with the exact amount and reference.
function buildUpiUri({ vpa, name, amount, note, ref, currency = 'MXN' }) {
  const target = String(vpa || '').trim();
  if (/^https?:\/\//i.test(target)) {
    return target;
  }
  const parts = ['SPEI', `CLABE/Cuenta: ${target}`];
  if (name) parts.push(`Beneficiario: ${String(name).slice(0, 60)}`);
  if (amount > 0) parts.push(`Monto: ${Number(amount).toFixed(2)} ${currency}`);
  if (ref) parts.push(`Ref: ${String(ref).slice(0, 35)}`);
  else if (note) parts.push(`Concepto: ${String(note).slice(0, 60)}`);
  return parts.join(' | ');
}

module.exports = { buildUpiUri };
