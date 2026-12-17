/**
 * E-Way Bill JSON export.
 *
 * Builds the JSON file accepted by the NIC E-Way Bill portal
 * (ewaybillgst.gov.in → e-Waybill → Generate Bulk). Upload the file there to
 * generate the e-way bill for free, without an API subscription.
 *
 * Field names follow the portal's bulk-generation format (version 1.0.0621).
 */
import type { BusinessProfile, Invoice } from '../types';

export const EWB_JSON_VERSION = '1.0.0621';

/** GST state codes, keyed by the state names used in INDIAN_STATES. */
export const GST_STATE_CODES: Record<string, number> = {
  'Jammu & Kashmir': 1,
  'Himachal Pradesh': 2,
  'Punjab': 3,
  'Chandigarh': 4,
  'Uttarakhand': 5,
  'Haryana': 6,
  'Delhi': 7,
  'Rajasthan': 8,
  'Uttar Pradesh': 9,
  'Bihar': 10,
  'Sikkim': 11,
  'Arunachal Pradesh': 12,
  'Nagaland': 13,
  'Manipur': 14,
  'Mizoram': 15,
  'Tripura': 16,
  'Meghalaya': 17,
  'Assam': 18,
  'West Bengal': 19,
  'Jharkhand': 20,
  'Odisha': 21,
  'Chhattisgarh': 22,
  'Madhya Pradesh': 23,
  'Gujarat': 24,
  'Dadra and Nagar Haveli and Daman and Diu': 26,
  'Maharashtra': 27,
  'Karnataka': 29,
  'Goa': 30,
  'Lakshadweep': 31,
  'Kerala': 32,
  'Tamil Nadu': 33,
  'Puducherry': 34,
  'Andaman and Nicobar Islands': 35,
  'Telangana': 36,
  'Andhra Pradesh': 37,
  'Ladakh': 38,
};

export function stateCode(state: string): number | undefined {
  const key = Object.keys(GST_STATE_CODES).find(
    s => s.toLowerCase() === state.trim().toLowerCase(),
  );
  return key ? GST_STATE_CODES[key] : undefined;
}

export type TransMode = 1 | 2 | 3 | 4; // Road | Rail | Air | Ship

export interface EwbTransport {
  transMode: TransMode;
  /** Approximate distance in km between dispatch and delivery pincodes. */
  distanceKm: number;
  vehicleNo?: string;          // required for Road unless transporterId is given
  transporterId?: string;      // 15-char transporter GSTIN / TRANSIN
  transporterName?: string;
  transDocNo?: string;         // LR / RR / AWB no. (required for Rail/Air/Ship)
  transDocDate?: string;       // DD/MM/YYYY
  /** Delivery pincode; defaults to the customer's pincode on the invoice. */
  toPincode?: string;
}

/** Portal unit codes (UQC) for the units used on invoices. */
function qtyUnit(unit: string): string {
  switch (unit.trim().toLowerCase()) {
    case 'bag': return 'BAG';
    case 'pouch':
    case 'packet': return 'PAC';
    case 'kg': return 'KGS';
    default: return 'NOS';
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Keep only characters the portal accepts in names/addresses, and cap length. */
function clean(s: string | undefined, max: number): string {
  return (s ?? '')
    .replace(/[^A-Za-z0-9 ,.\-/&()#@']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function normaliseVehicleNo(v: string): string {
  return v.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/** Returns a list of problems that would make the portal reject the bill. */
export function validateEwb(invoice: Invoice, bp: BusinessProfile, t: EwbTransport): string[] {
  const errs: string[] = [];
  const c = invoice.customerSnapshot;
  if (invoice.docType === 'proforma') errs.push('E-way bill cannot be generated for a proforma invoice.');
  if (invoice.cancelled) errs.push('Invoice is cancelled.');
  if (!/^[0-9A-Z]{15}$/.test((bp.gstin ?? '').trim().toUpperCase())) errs.push('Business GSTIN is missing or invalid (Settings).');
  if (!/^\d{6}$/.test(bp.pinCode.trim())) errs.push('Business PIN code must be 6 digits (Settings).');
  if (!stateCode(bp.state)) errs.push(`Unknown business state "${bp.state}".`);
  if (!stateCode(c.state)) errs.push(`Unknown customer state "${c.state}".`);
  const toPin = (t.toPincode ?? c.pinCode ?? '').trim();
  if (!/^\d{6}$/.test(toPin)) errs.push('Delivery PIN code must be 6 digits.');
  if (!(t.distanceKm >= 1 && t.distanceKm <= 4000)) errs.push('Distance must be between 1 and 4000 km.');
  if (t.transMode === 1) {
    if (!t.vehicleNo?.trim() && !t.transporterId?.trim()) errs.push('Enter a vehicle number (or a transporter ID).');
    if (t.vehicleNo?.trim() && !/^[A-Z]{2}[0-9A-Z]{4,9}$/.test(normaliseVehicleNo(t.vehicleNo))) {
      errs.push('Vehicle number looks invalid (e.g. RJ14GB1234).');
    }
  } else if (!t.transDocNo?.trim() || !t.transDocDate?.trim()) {
    errs.push('Transport document number and date are required for Rail / Air / Ship.');
  }
  if (t.transporterId?.trim() && !/^[0-9A-Z]{15}$/.test(t.transporterId.trim().toUpperCase())) {
    errs.push('Transporter ID must be 15 characters.');
  }
  if (invoice.items.some(i => !/^\d{4,8}$/.test(i.hsnCode.trim()))) errs.push('Every item needs a 4–8 digit HSN code.');
  return errs;
}

export function buildEwayBillJson(invoice: Invoice, bp: BusinessProfile, t: EwbTransport) {
  const c = invoice.customerSnapshot;
  const fromState = stateCode(bp.state)!;
  const toState = stateCode(c.state)!;
  const custGstin = (c.gstin ?? '').trim().toUpperCase();

  const totalValue = r2(invoice.items.reduce((a, i) => a + i.taxableValue, 0));
  const cgstValue = r2(invoice.cgstTotal);
  const sgstValue = r2(invoice.sgstTotal);
  const igstValue = r2(invoice.igstTotal);
  const totInvValue = r2(invoice.grandTotal);
  // Discount, transport, loading and round-off all land in "Other Amount (+/-)"
  // so that taxable + tax + other = invoice total, as the portal checks.
  const othValue = r2(totInvValue - totalValue - cgstValue - sgstValue - igstValue);

  const road = t.transMode === 1;

  const bill = {
    userGstin: bp.gstin.trim().toUpperCase(),
    supplyType: 'O',
    subSupplyType: 1,
    subSupplyDesc: '',
    docType: 'INV',
    docNo: invoice.invoiceNo.slice(0, 16),
    docDate: invoice.invoiceDate,
    transType: 1,
    fromGstin: bp.gstin.trim().toUpperCase(),
    fromTrdName: clean(bp.name, 100),
    fromAddr1: clean(bp.address1, 120),
    fromAddr2: clean(bp.address2, 120),
    fromPlace: clean(bp.city, 50),
    fromPincode: parseInt(bp.pinCode.trim(), 10),
    fromStateCode: fromState,
    actualFromStateCode: fromState,
    toGstin: custGstin.length === 15 ? custGstin : 'URP',
    toTrdName: clean(c.firmName || c.name, 100),
    toAddr1: clean(c.address1, 120),
    toAddr2: clean(c.address2, 120),
    toPlace: clean(c.city, 50),
    toPincode: parseInt((t.toPincode ?? c.pinCode ?? '').trim(), 10),
    toStateCode: toState,
    actualToStateCode: toState,
    totalValue,
    cgstValue,
    sgstValue,
    igstValue,
    cessValue: 0,
    TotNonAdvolVal: 0,
    OthValue: othValue,
    totInvValue,
    transMode: t.transMode,
    transDistance: Math.round(t.distanceKm),
    transporterName: clean(t.transporterName, 100),
    transporterId: (t.transporterId ?? '').trim().toUpperCase(),
    transDocNo: (t.transDocNo ?? '').trim(),
    transDocDate: (t.transDocDate ?? '').trim(),
    vehicleNo: road && t.vehicleNo ? normaliseVehicleNo(t.vehicleNo) : '',
    vehicleType: road ? 'R' : '',
    mainHsnCode: parseInt(invoice.items[0]?.hsnCode ?? '0', 10),
    itemList: invoice.items.map((i, idx) => ({
      itemNo: idx + 1,
      productName: clean(i.product, 100),
      productDesc: clean(`${i.product} ${i.variant}`, 100),
      hsnCode: parseInt(i.hsnCode.trim(), 10),
      quantity: i.quantity,
      qtyUnit: qtyUnit(i.unit),
      taxableAmount: r2(i.taxableValue),
      sgstRate: i.sgst > 0 ? i.gstRate / 2 : 0,
      cgstRate: i.cgst > 0 ? i.gstRate / 2 : 0,
      igstRate: i.igst > 0 ? i.gstRate : 0,
      cessRate: 0,
      cessNonAdvol: 0,
    })),
  };

  return { version: EWB_JSON_VERSION, billLists: [bill] };
}

export function ewayBillFileName(invoice: Invoice): string {
  return `EWB_${invoice.invoiceNo.replace(/[^A-Za-z0-9]+/g, '-')}.json`;
}
