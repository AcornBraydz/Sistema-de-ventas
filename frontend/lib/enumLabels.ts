import type { TranslationKey } from "./i18n";

// Maps backend enum values (which are stored/compared in English) to the
// translation key used to render them. Each returns null for values we don't
// know about so callers can fall back to showing the raw value.

export function paymentMethodKey(method: string): TranslationKey | null {
  switch (method) {
    case "CASH":
      return "payment.cash";
    case "UPI":
      return "payment.upi";
    case "CARD":
      return "payment.card";
    case "CREDIT":
      return "payment.credit";
    case "DUE_ADJUST":
      return "payment.dueAdjust";
    default:
      return null;
  }
}

export function orderStatusKey(status: string): TranslationKey | null {
  switch (status) {
    case "NEW":
      return "orderStatus.new";
    case "PACKING":
      return "orderStatus.packing";
    case "READY":
      return "orderStatus.ready";
    case "COLLECTED":
      return "orderStatus.collected";
    case "CANCELLED":
      return "orderStatus.cancelled";
    default:
      return null;
  }
}

export function purchaseOrderStatusKey(status: string): TranslationKey | null {
  switch (status) {
    case "DRAFT":
      return "poStatus.draft";
    case "SENT":
      return "poStatus.sent";
    case "RECEIVED":
      return "poStatus.received";
    case "CANCELLED":
      return "poStatus.cancelled";
    default:
      return null;
  }
}

export function transferStatusKey(status: string): TranslationKey | null {
  switch (status) {
    case "PENDING":
      return "transferStatus.pending";
    case "SHIPPED":
      return "transferStatus.shipped";
    case "RECEIVED":
      return "transferStatus.received";
    default:
      return null;
  }
}

export function roleKey(role: string): TranslationKey | null {
  switch (role) {
    case "admin":
      return "role.admin";
    case "cashier":
      return "role.cashier";
    case "franchisor":
      return "role.franchisor";
    default:
      return null;
  }
}

export function warrantyEventKey(type: string): TranslationKey | null {
  switch (type) {
    case "SOLD":
      return "warrantyEvent.sold";
    case "RETURNED":
      return "warrantyEvent.returned";
    case "CLAIM":
      return "warrantyEvent.claim";
    default:
      return null;
  }
}

export function productCategoryKey(category: string): TranslationKey | null {
  switch (category) {
    case "Classic Popcorn":
      return "category.classicPopcorn";
    case "Sweet Popcorn":
      return "category.sweetPopcorn";
    case "Spicy Popcorn":
      return "category.spicyPopcorn";
    case "Combos":
      return "category.combos";
    case "Toppings":
      return "category.toppings";
    case "Supplies":
      return "category.supplies";
    case "Groceries":
      return "category.groceries";
    case "Beverages":
      return "category.beverages";
    case "Snacks":
      return "category.snacks";
    case "Other":
      return "category.other";
    default:
      return null;
  }
}

export function unitNameKey(code: string): TranslationKey | null {
  switch (code) {
    case "H87":
      return "unit.H87";
    case "KGM":
      return "unit.KGM";
    case "GRM":
      return "unit.GRM";
    case "LTR":
      return "unit.LTR";
    case "XBG":
      return "unit.XBG";
    case "XPK":
      return "unit.XPK";
    case "XBX":
      return "unit.XBX";
    case "BO":
      return "unit.BO";
    case "XCA":
      return "unit.XCA";
    case "DZN":
      return "unit.DZN";
    case "E48":
      return "unit.E48";
    case "ACT":
      return "unit.ACT";
    case "XUN":
      return "unit.XUN";
    case "BAG":
      return "unit.BAG";
    case "BAL":
      return "unit.BAL";
    case "BDL":
      return "unit.BDL";
    case "BOX":
      return "unit.BOX";
    case "BTL":
      return "unit.BTL";
    case "CAN":
      return "unit.CAN";
    case "CTN":
      return "unit.CTN";
    case "DOZ":
      return "unit.DOZ";
    case "DRM":
      return "unit.DRM";
    case "GMS":
      return "unit.GMS";
    case "GRS":
      return "unit.GRS";
    case "KGS":
      return "unit.KGS";
    case "KLR":
      return "unit.KLR";
    case "MLT":
      return "unit.MLT";
    case "MTR":
      return "unit.MTR";
    case "MTS":
      return "unit.MTS";
    case "NOS":
      return "unit.NOS";
    case "PAC":
      return "unit.PAC";
    case "PCS":
      return "unit.PCS";
    case "PRS":
      return "unit.PRS";
    case "QTL":
      return "unit.QTL";
    case "ROL":
      return "unit.ROL";
    case "SET":
      return "unit.SET";
    case "SQF":
      return "unit.SQF";
    case "SQM":
      return "unit.SQM";
    case "TBS":
      return "unit.TBS";
    case "THD":
      return "unit.THD";
    case "TON":
      return "unit.TON";
    case "TUB":
      return "unit.TUB";
    case "UNT":
      return "unit.UNT";
    case "YDS":
      return "unit.YDS";
    case "OTH":
      return "unit.OTH";
    default:
      return null;
  }
}

// Display labels: the translated text when the value is known, otherwise the
// raw value in a readable form (so a new server-side value never renders blank).
type Translate = (key: TranslationKey) => string;
const labeller = (keyOf: (value: string) => TranslationKey | null, fallback: (value: string) => string) => (t: Translate, value: string): string => {
  const key = keyOf(value);
  return key ? t(key) : fallback(value);
};
const asIs = (v: string) => v;
const lower = (v: string) => v.toLowerCase();

export const paymentMethodLabel = labeller(paymentMethodKey, asIs);
export const roleLabel = labeller(roleKey, asIs);
export const orderStatusLabel = labeller(orderStatusKey, lower);
export const purchaseOrderStatusLabel = labeller(purchaseOrderStatusKey, lower);
export const transferStatusLabel = labeller(transferStatusKey, lower);
export const warrantyEventLabel = labeller(warrantyEventKey, (v) => v.charAt(0) + v.slice(1).toLowerCase());
