// Supported currencies and their default symbols. The active currency is
// stored in ShopSettings; the frontend formats amounts using the symbol.
// Oriented to Mexico: Peso mexicano (MXN) is the default, with USD as secondary option.
const CURRENCIES = {
  MXN: { symbol: 'Mex$', label: 'Peso mexicano' },
  USD: { symbol: '$', label: 'Dólar estadounidense' },
};

const ALL_CURRENCIES = {
  ...CURRENCIES,
  EUR: { symbol: '€', label: 'Euro' },
};

function symbolFor(code, fallback) {
  return ALL_CURRENCIES[code]?.symbol || fallback || code;
}

module.exports = { CURRENCIES, ALL_CURRENCIES, symbolFor };
