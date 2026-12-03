// Where the shop trades decides which local rules apply. Every region-specific
// branch asks one of these, so adding a market means editing this file rather
// than hunting for `currencyCode === ...` and `vfEnabled` checks.

const MEXICO_CURRENCY = 'MXN';
const SPAIN_CURRENCY = 'EUR';

// VERI*FACTU records are produced only for a Spanish (euro) shop that enabled it.
const verifactuActive = (shop) => !!shop?.vfEnabled && shop.currencyCode === SPAIN_CURRENCY;
const usesSpanishInvoices = verifactuActive;

// Transfer / SPEI payment QR is available whenever the shop configures a CLABE/account or link.
const supportsUpi = (shop) => Boolean(shop?.upiId);

// Customer phone numbers in Mexico are 10 digits without country code; prepend
// Mexico's calling code (52) when opening a WhatsApp link.
const withCountryPrefix = (shop, phone) => (phone.length === 10 && shop?.currencyCode !== SPAIN_CURRENCY ? `52${phone}` : phone);

module.exports = { MEXICO_CURRENCY, SPAIN_CURRENCY, usesSpanishInvoices, verifactuActive, supportsUpi, withCountryPrefix };
