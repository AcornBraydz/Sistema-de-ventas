// Datos de referencia estables para México (SAT, INEGI/SEPOMEX y Banxico):
// tasas de IVA, entidades federativas, regímenes fiscales SAT, claves de unidad
// SAT (c_ClaveUnidad) y validación estructural de RFC. Los catálogos masivos
// (c_ClaveProdServ completo, códigos postales SEPOMEX) se importan en
// Configuración → Datos de referencia.

// Tasas de IVA vigentes en México ante el SAT (0%, 8% estímulo frontera, 16% general).
export const IVA_RATES = [0, 8, 16] as const;
export const GST_RATES = IVA_RATES;

// 32 Entidades Federativas de México (códigos oficiales INEGI / SAT).
export const MEXICO_STATES: { code: string; name: string }[] = [
  { code: "AGU", name: "Aguascalientes" },
  { code: "BCN", name: "Baja California" },
  { code: "BCS", name: "Baja California Sur" },
  { code: "CAM", name: "Campeche" },
  { code: "CHP", name: "Chiapas" },
  { code: "CHH", name: "Chihuahua" },
  { code: "CMX", name: "Ciudad de México" },
  { code: "COA", name: "Coahuila" },
  { code: "COL", name: "Colima" },
  { code: "DUR", name: "Durango" },
  { code: "GUA", name: "Guanajuato" },
  { code: "GRO", name: "Guerrero" },
  { code: "HID", name: "Hidalgo" },
  { code: "JAL", name: "Jalisco" },
  { code: "MEX", name: "Estado de México" },
  { code: "MIC", name: "Michoacán" },
  { code: "MOR", name: "Morelos" },
  { code: "NAY", name: "Nayarit" },
  { code: "NLE", name: "Nuevo León" },
  { code: "OAX", name: "Oaxaca" },
  { code: "PUE", name: "Puebla" },
  { code: "QUE", name: "Querétaro" },
  { code: "ROO", name: "Quintana Roo" },
  { code: "SLP", name: "San Luis Potosí" },
  { code: "SIN", name: "Sinaloa" },
  { code: "SON", name: "Sonora" },
  { code: "TAB", name: "Tabasco" },
  { code: "TAM", name: "Tamaulipas" },
  { code: "TLA", name: "Tlaxcala" },
  { code: "VER", name: "Veracruz" },
  { code: "YUC", name: "Yucatán" },
  { code: "ZAC", name: "Zacatecas" },
];

// Catálogo oficial SAT c_RegimenFiscal (CFDI 4.0).
export const SAT_TAX_SYSTEMS: { code: string; label: string }[] = [
  { code: "601", label: "601 — General de Ley Personas Morales" },
  { code: "603", label: "603 — Personas Morales con Fines no Lucrativos" },
  { code: "605", label: "605 — Sueldos y Salarios e Ingresos Asimilados" },
  { code: "606", label: "606 — Arrendamiento" },
  { code: "608", label: "608 — Demás ingresos" },
  { code: "611", label: "611 — Ingresos por Dividendos" },
  { code: "612", label: "612 — Personas Físicas con Actividades Empresariales y Profesionales" },
  { code: "614", label: "614 — Ingresos por intereses" },
  { code: "616", label: "616 — Sin obligaciones fiscales" },
  { code: "620", label: "620 — Sociedades Cooperativas de Producción" },
  { code: "621", label: "621 — Incorporación Fiscal" },
  { code: "625", label: "625 — Actividades Empresariales con Plataformas Tecnológicas" },
  { code: "626", label: "626 — Régimen Simplificado de Confianza (RESICO)" },
];

// Claves de Unidad SAT (c_ClaveUnidad) más comunes para comercio minorista en México.
export const UQC_UNITS: { code: string; name: string }[] = [
  { code: "H87", name: "PIEZA" },
  { code: "KGM", name: "KILOGRAMO" },
  { code: "GRM", name: "GRAMO" },
  { code: "LTR", name: "LITRO" },
  { code: "MLT", name: "MILILITRO" },
  { code: "MTR", name: "METRO" },
  { code: "XBG", name: "BOLSA" },
  { code: "XPK", name: "PAQUETE" },
  { code: "XBX", name: "CAJA" },
  { code: "BO", name: "BOTELLA" },
  { code: "XCA", name: "LATA" },
  { code: "DZN", name: "DOCENA" },
  { code: "SET", name: "JUEGO" },
  { code: "E48", name: "UNIDAD DE SERVICIO" },
  { code: "ACT", name: "ACTIVIDAD" },
  { code: "XUN", name: "UNIDAD" },
  { code: "OTH", name: "OTROS" },
];

export const GENERIC_PRODUCT_CATEGORIES = [
  "Classic Popcorn",
  "Sweet Popcorn",
  "Spicy Popcorn",
  "Combos",
  "Beverages",
  "Snacks",
  "Toppings",
  "Supplies",
  "Other",
] as const;

// Validación estructural de RFC mexicano (SAT):
// - Persona Moral: 3 letras + 6 dígitos (YYMMDD) + 3 alfanuméricos = 12 caracteres
// - Persona Física: 4 letras + 6 dígitos (YYMMDD) + 3 alfanuméricos = 13 caracteres
const RFC_RE = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

export function isValidRfcFormat(rfc: string): boolean {
  return RFC_RE.test(rfc.trim().toUpperCase());
}

export function rfcPersonType(rfc: string): "moral" | "fisica" | "generic" | null {
  const clean = rfc.trim().toUpperCase();
  if (!RFC_RE.test(clean)) return null;
  if (clean === "XAXX010101000" || clean === "XEXX010101000") return "generic";
  return clean.length === 12 ? "moral" : "fisica";
}
