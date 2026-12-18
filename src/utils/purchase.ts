/** Purchase bill calculations: GST split, totals and checks. */
import type { PurchaseBill, PurchaseItem } from '../types';
import { GST_STATE_CODES } from './ewaybill';
import { cleanGstin, gstinFormatOk } from './gstReturn';

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export const PURCHASE_GST_RATES = [0, 5, 12, 18, 28];
export const PURCHASE_UNITS = ['KGS', 'QTL', 'NOS', 'BAG', 'PAC', 'LTR', 'MTR', 'OTH'];

/** State name from the first two digits of a GSTIN, if known. */
export function stateFromGstin(gstin: string): string | undefined {
  const code = Number(cleanGstin(gstin).slice(0, 2));
  return Object.keys(GST_STATE_CODES).find(s => GST_STATE_CODES[s] === code);
}

/** Splits a line's GST: IGST for another state, otherwise half CGST + half SGST. */
export function taxLine(item: Pick<PurchaseItem, 'taxableValue' | 'gstRate'>, inter: boolean) {
  const tax = r2((item.taxableValue || 0) * (item.gstRate || 0) / 100);
  if (inter) return { cgst: 0, sgst: 0, igst: tax };
  const cgst = r2(tax / 2);
  return { cgst, sgst: r2(tax - cgst), igst: 0 };
}

export interface PurchaseDraft {
  id: string;
  supplierName: string;
  supplierGstin?: string;
  supplierState: string;
  billNo: string;
  billDate: string; // DD/MM/YYYY
  items: Omit<PurchaseItem, 'cgst' | 'sgst' | 'igst'>[];
  otherCharges?: number;
  itcEligible: boolean;
  notes?: string;
}

/** Works out each line's tax and the bill totals (rounded to the rupee). */
export function computePurchaseBill(d: PurchaseDraft, businessState: string): PurchaseBill {
  const inter = d.supplierState.trim().toLowerCase() !== businessState.trim().toLowerCase();
  const items: PurchaseItem[] = d.items
    .filter(i => i.description.trim() || i.taxableValue > 0)
    .map(i => ({ ...i, description: i.description.trim(), hsnCode: i.hsnCode.trim(), taxableValue: r2(i.taxableValue), ...taxLine(i, inter) }));
  const sum = (k: 'taxableValue' | 'cgst' | 'sgst' | 'igst') => r2(items.reduce((a, i) => a + i[k], 0));
  const taxableTotal = sum('taxableValue');
  const cgstTotal = sum('cgst');
  const sgstTotal = sum('sgst');
  const igstTotal = sum('igst');
  const otherCharges = r2(d.otherCharges ?? 0);
  const exact = taxableTotal + cgstTotal + sgstTotal + igstTotal + otherCharges;
  const totalAmount = Math.round(exact);
  const gstin = d.supplierGstin ? cleanGstin(d.supplierGstin) : '';
  return {
    id: d.id,
    supplierName: d.supplierName.trim(),
    supplierGstin: gstin || undefined,
    supplierState: d.supplierState,
    billNo: d.billNo.trim(),
    billDate: d.billDate,
    isInterState: inter,
    items,
    taxableTotal, cgstTotal, sgstTotal, igstTotal, otherCharges,
    roundOff: r2(totalAmount - exact),
    totalAmount,
    itcEligible: d.itcEligible,
    notes: d.notes?.trim() || undefined,
  };
}

export function validatePurchaseBill(b: PurchaseBill): string[] {
  const errs: string[] = [];
  if (!b.supplierName) errs.push('Enter the supplier name.');
  if (!b.billNo) errs.push('Enter the bill number.');
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(b.billDate)) errs.push('Enter the bill date.');
  if (!b.supplierState) errs.push('Select the supplier state.');
  if (b.supplierGstin && !gstinFormatOk(b.supplierGstin)) errs.push('Supplier GSTIN is not in the right format (15 characters, e.g. 08ABCDE1234F1Z5).');
  if (b.supplierGstin && gstinFormatOk(b.supplierGstin)) {
    const st = stateFromGstin(b.supplierGstin);
    if (st && st.toLowerCase() !== b.supplierState.toLowerCase()) errs.push(`Supplier GSTIN is from ${st}, but the state selected is ${b.supplierState}.`);
  }
  if (b.items.length === 0) errs.push('Add at least one item.');
  b.items.forEach((i, n) => {
    if (!i.description) errs.push(`Item ${n + 1}: enter a description.`);
    if (!(i.taxableValue > 0)) errs.push(`Item ${n + 1}: enter the amount before GST.`);
  });
  const tax = b.cgstTotal + b.sgstTotal + b.igstTotal;
  if (b.itcEligible && tax > 0 && !b.supplierGstin) errs.push('Input tax credit needs the supplier GSTIN. Add it, or untick "Claim ITC".');
  return errs;
}

/** Input tax credit from the period's purchase bills (GSTR-3B Table 4A(5) "All other ITC"). */
export function purchaseItc(bills: PurchaseBill[]) {
  const eligible = bills.filter(b => b.itcEligible && b.supplierGstin);
  // Blocked credit (Table 4D): GST charged by a registered supplier that you chose not to claim.
  const blocked = bills.filter(b => !b.itcEligible && b.supplierGstin);
  const tot = (list: PurchaseBill[]) => ({
    iamt: r2(list.reduce((a, b) => a + b.igstTotal, 0)),
    camt: r2(list.reduce((a, b) => a + b.cgstTotal, 0)),
    samt: r2(list.reduce((a, b) => a + b.sgstTotal, 0)),
  });
  return { eligible: tot(eligible), ineligible: tot(blocked), bills: eligible.length, taxable: r2(eligible.reduce((a, b) => a + b.taxableTotal, 0)) };
}
