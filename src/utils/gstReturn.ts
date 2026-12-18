/**
 * GST returns (GSTR-1 and GSTR-3B) built from the month's invoices.
 *
 * The JSON shapes follow the files the GST portal's offline tool accepts, as
 * written by Free-GST-Billing-Software (MIT, DiceCodes) — src/utils/gstr1Build.js
 * and gstr1Json.js — which in turn follows India Compliance (resilient-tech).
 *
 * Millbook only issues tax invoices to buyers in India (no credit notes,
 * exports, SEZ or reverse charge), so only these GSTR-1 tables apply:
 *   b2b (4A), b2cl (5), b2cs (7), nil (8), hsn (12), doc_issue (13).
 *
 * A line that charged no GST (e.g. 0% bags above 25 kg, or GST switched off
 * for the order) is reported as nil-rated in Table 8 and GSTR-3B 3.1(c).
 */
import type { BusinessProfile, Invoice, OrderItem, PurchaseBill } from '../types';
import { stateCode } from './ewaybill';
import { purchaseItc } from './purchase';

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export const GSTR1_VERSION = 'GST3.1.6';
export const GSTR3B_VERSION = 'GST3.0.4';
export const HSN_DESC_MAX = 30;

// ─── Period helpers ─────────────────────────────────────────────────────────

/** Return period as the portal writes it: MMYYYY. */
export const returnPeriod = (month: number, year: number) => `${String(month).padStart(2, '0')}${year}`;

export function periodRange(month: number, year: number): { from: string; to: string } {
  const last = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  return { from: `01/${mm}/${year}`, to: `${last}/${mm}/${year}` };
}

/** DD/MM/YYYY → DD-MM-YYYY (portal date format). */
const portalDate = (d: string) => d.replace(/\//g, '-');

/** DD/MM/YYYY → YYYYMMDD number, for comparisons. */
const dateKey = (d: string) => {
  const [dd, mm, yyyy] = d.split('/');
  return Number(`${yyyy}${mm}${dd}`);
};

/** B2C Large limit: ₹1 lakh from 1 Aug 2024, ₹2.5 lakh before. */
export const b2clThreshold = (invoiceDate: string) => (dateKey(invoiceDate) >= 20240801 ? 100000 : 250000);

/** From the May 2025 return, the HSN summary is split into B2B and B2C lists. */
export const hsnSplitFrom = (fp: string) => Number(fp.slice(2)) * 100 + Number(fp.slice(0, 2)) >= 202505;

// ─── Validation helpers ─────────────────────────────────────────────────────

export const cleanGstin = (v?: string) => {
  const tight = String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return tight.length === 15 ? tight : String(v ?? '').trim().toUpperCase();
};
export const gstinFormatOk = (g: string) => /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d][A-Z][A-Z\d]$/.test(g);
export const cleanHsn = (v: string) => String(v ?? '').replace(/[\s.]/g, '');
export const hsnFormatOk = (h: string) => /^(\d{4}|\d{6}|\d{8})$/.test(cleanHsn(h));
const pos = (state: string) => String(stateCode(state) ?? 0).padStart(2, '0');

/** Invoices for the designated test customer use the TEST/ series — never reported. */
export const isTestInvoice = (inv: Invoice) => /^TEST\//i.test(inv.invoiceNo);

// ─── Line classification ────────────────────────────────────────────────────

interface Split { rt: number; txval: number; iamt: number; camt: number; samt: number; taxed: boolean }

function splitLine(item: OrderItem): Split {
  const tax = (item.cgst || 0) + (item.sgst || 0) + (item.igst || 0);
  const taxed = tax > 0;
  return {
    rt: taxed ? item.gstRate : 0,
    txval: item.taxableValue,
    iamt: item.igst || 0,
    camt: item.cgst || 0,
    samt: item.sgst || 0,
    taxed,
  };
}

type Rates = Record<string, { txval: number; iamt: number; camt: number; samt: number }>;

function byRate(inv: Invoice): Rates {
  const m: Rates = {};
  for (const item of inv.items) {
    const s = splitLine(item);
    if (!s.taxed) continue;
    const k = String(s.rt);
    m[k] = m[k] ?? { txval: 0, iamt: 0, camt: 0, samt: 0 };
    m[k].txval += s.txval; m[k].iamt += s.iamt; m[k].camt += s.camt; m[k].samt += s.samt;
  }
  return m;
}

const rowsTotal = (rates: Rates) =>
  r2(Object.values(rates).reduce((a, d) => a + d.txval + d.iamt + d.camt + d.samt, 0));

/** Invoice value before round-off (a total rounded down would be less than value + tax). */
const docValue = (inv: Invoice) => r2(inv.grandTotal - (inv.roundOff || 0));

// ─── The return ─────────────────────────────────────────────────────────────

export interface GstReturnWarning { level: 'error' | 'warning' | 'info'; message: string }

export interface GstReturnSummary {
  fp: string;
  counts: { total: number; reported: number; cancelled: number; test: number };
  b2b: { invoices: number; txval: number; tax: number };
  b2cl: { invoices: number; txval: number; tax: number };
  b2cs: { rows: number; txval: number; tax: number };
  nil: { txval: number };
  hsnRows: HsnRow[];
  docs: DocSeries[];
  outward: { txval: number; iamt: number; camt: number; samt: number }; // GSTR-3B 3.1(a)
  itc: ReturnType<typeof purchaseItc>;                                    // GSTR-3B Table 4
  payable: SetOff;
  warnings: GstReturnWarning[];
  gstr1: Record<string, unknown>;
  gstr3b: Record<string, unknown>;
}

export interface HsnRow {
  b2b: boolean; hsn_sc: string; desc: string; uqc: string; qty: number; rt: number;
  txval: number; iamt: number; camt: number; samt: number; csamt: number;
}

export interface DocSeries { series: string; from: string; to: string; total: number; cancelled: number }

const trailingNo = (n: string) => Number((n.match(/(\d+)\s*$/) ?? [])[1] ?? 0);

export function docIssueSummary(invoices: Invoice[]): DocSeries[] {
  const map: Record<string, DocSeries> = {};
  for (const inv of invoices) {
    const series = inv.invoiceNo.replace(/\d+\s*$/, '');
    const d = map[series] ?? (map[series] = { series, from: inv.invoiceNo, to: inv.invoiceNo, total: 0, cancelled: 0 });
    d.total++;
    if (inv.cancelled) d.cancelled++;
    if (trailingNo(inv.invoiceNo) < trailingNo(d.from)) d.from = inv.invoiceNo;
    if (trailingNo(inv.invoiceNo) > trailingNo(d.to)) d.to = inv.invoiceNo;
  }
  return Object.values(map).sort((a, b) => a.series.localeCompare(b.series));
}

/** Remove '', null, undefined, empty arrays and empty objects — the portal rejects blanks. 0 stays. */
export function stripEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    const list = value.map(stripEmpty).filter(v => v !== undefined);
    return list.length ? list : undefined;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const s = stripEmpty(v);
      if (s !== undefined) out[k] = s;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return value === '' || value === null || value === undefined ? undefined : value;
}

type Heads = { iamt: number; camt: number; samt: number };
export interface SetOff { cash: Heads; creditLeft: Heads }

/**
 * Pays the output tax from input tax credit in the order the law sets
 * (sec. 49 / rule 88A): IGST credit first — against IGST, then CGST, then SGST;
 * then CGST credit against CGST, then IGST; then SGST credit against SGST,
 * then IGST. CGST credit can never pay SGST, nor SGST pay CGST.
 * What is left is paid in cash; unused credit carries forward.
 */
export function setOff(output: Heads, credit: Heads): SetOff {
  const due = { ...output };
  const left = { ...credit };
  const use = (from: keyof Heads, to: keyof Heads) => {
    const x = Math.min(left[from], due[to]);
    left[from] = r2(left[from] - x);
    due[to] = r2(due[to] - x);
  };
  use('iamt', 'iamt'); use('iamt', 'camt'); use('iamt', 'samt');
  use('camt', 'camt'); use('camt', 'iamt');
  use('samt', 'samt'); use('samt', 'iamt');
  return { cash: due, creditLeft: left };
}

export function buildGstReturn(
  allInvoices: Invoice[],
  bp: BusinessProfile,
  month: number,
  year: number,
  purchases: PurchaseBill[] = [],
): GstReturnSummary {
  const fp = returnPeriod(month, year);
  const gstin = cleanGstin(bp.gstin);
  const warnings: GstReturnWarning[] = [];

  const inPeriod = allInvoices.filter(inv => {
    const [, mm, yyyy] = inv.invoiceDate.split('/').map(Number);
    return mm === month && yyyy === year && inv.docType !== 'proforma';
  });
  const test = inPeriod.filter(isTestInvoice);
  const docInvoices = inPeriod.filter(inv => !isTestInvoice(inv));
  const active = docInvoices.filter(inv => !inv.cancelled);

  if (!gstinFormatOk(gstin)) warnings.push({ level: 'error', message: 'Your business GSTIN is missing or not in the right format (Settings).' });
  if (test.length) warnings.push({ level: 'info', message: `${test.length} TEST invoice(s) are left out of the return.` });

  // Which table each invoice goes in.
  const regOf = (inv: Invoice) => {
    const g = cleanGstin(inv.customerSnapshot.gstin);
    return g && gstinFormatOk(g) ? g : '';
  };
  const badGstin = active.filter(inv => inv.customerSnapshot.gstin?.trim() && !regOf(inv));
  if (badGstin.length) {
    warnings.push({
      level: 'warning',
      message: `Customer GSTIN not valid on ${badGstin.map(i => i.invoiceNo).join(', ')} — reported as B2C (unregistered). Fix the customer's GSTIN if they are registered.`,
    });
  }

  const b2bInv = active.filter(inv => regOf(inv));
  const b2cInv = active.filter(inv => !regOf(inv));
  const isLarge = (inv: Invoice) => inv.isInterState && docValue(inv) > b2clThreshold(inv.invoiceDate);
  const b2clInv = b2cInv.filter(isLarge);
  const b2csInv = b2cInv.filter(inv => !isLarge(inv));

  const shortValue: string[] = [];
  const itmsOf = (rates: Rates, withIntra: boolean) =>
    Object.entries(rates).map(([rt, d], i) => ({
      num: i + 1,
      itm_det: withIntra
        ? { rt: Number(rt), txval: r2(d.txval), iamt: r2(d.iamt), camt: r2(d.camt), samt: r2(d.samt), csamt: 0 }
        : { rt: Number(rt), txval: r2(d.txval), iamt: r2(d.iamt), csamt: 0 },
    }));

  // Table 4A — B2B, per customer GSTIN.
  const b2bMap: Record<string, { ctin: string; inv: unknown[] }> = {};
  let b2bCount = 0, b2bTx = 0, b2bTax = 0;
  for (const inv of b2bInv) {
    const rates = byRate(inv);
    if (!Object.keys(rates).length) continue; // only nil-rated lines → Table 8 only
    const val = docValue(inv);
    if (rowsTotal(rates) > val) shortValue.push(inv.invoiceNo);
    const ctin = regOf(inv);
    (b2bMap[ctin] ??= { ctin, inv: [] }).inv.push({
      inum: inv.invoiceNo, idt: portalDate(inv.invoiceDate), val,
      pos: pos(inv.customerSnapshot.state), rchrg: 'N', inv_typ: 'R', itms: itmsOf(rates, true),
    });
    b2bCount++;
    for (const d of Object.values(rates)) { b2bTx += d.txval; b2bTax += d.iamt + d.camt + d.samt; }
  }

  // Table 5 — B2C Large: inter-state invoices above the limit, per place of supply.
  const b2clMap: Record<string, { pos: string; inv: unknown[] }> = {};
  let b2clCount = 0, b2clTx = 0, b2clTax = 0;
  for (const inv of b2clInv) {
    const rates = byRate(inv);
    if (!Object.keys(rates).length) continue;
    const val = docValue(inv);
    if (rowsTotal(rates) > val) shortValue.push(inv.invoiceNo);
    const p = pos(inv.customerSnapshot.state);
    (b2clMap[p] ??= { pos: p, inv: [] }).inv.push({
      inum: inv.invoiceNo, idt: portalDate(inv.invoiceDate), val, itms: itmsOf(rates, false),
    });
    b2clCount++;
    for (const d of Object.values(rates)) { b2clTx += d.txval; b2clTax += d.iamt; }
  }

  // Table 7 — B2C Small, summed by supply type, place of supply and rate.
  const b2csMap: Record<string, { sply_ty: string; pos: string; typ: string; rt: number; txval: number; iamt: number; camt: number; samt: number; csamt: number }> = {};
  for (const inv of b2csInv) {
    const sply_ty = inv.isInterState ? 'INTER' : 'INTRA';
    const p = inv.isInterState ? pos(inv.customerSnapshot.state) : pos(bp.state);
    for (const [rt, d] of Object.entries(byRate(inv))) {
      const k = `${sply_ty}_${p}_${rt}`;
      const row = (b2csMap[k] ??= { sply_ty, pos: p, typ: 'OE', rt: Number(rt), txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 });
      row.txval += d.txval; row.iamt += d.iamt; row.camt += d.camt; row.samt += d.samt;
    }
  }
  const b2cs = Object.values(b2csMap).map(r => ({ ...r, txval: r2(r.txval), iamt: r2(r.iamt), camt: r2(r.camt), samt: r2(r.samt) }));

  // Table 8 — nil-rated lines.
  const nilBy: Record<string, number> = {};
  for (const inv of active) {
    const ty = `${inv.isInterState ? 'INTR' : 'INTRA'}${regOf(inv) ? 'B2B' : 'B2C'}`;
    for (const item of inv.items) {
      const s = splitLine(item);
      if (!s.taxed) nilBy[ty] = (nilBy[ty] ?? 0) + s.txval;
    }
  }
  const nilInv = ['INTRB2B', 'INTRAB2B', 'INTRB2C', 'INTRAB2C']
    .filter(ty => r2(nilBy[ty] ?? 0) !== 0)
    .map(ty => ({ sply_ty: ty, nil_amt: r2(nilBy[ty]), expt_amt: 0, ngsup_amt: 0 }));
  const nilTotal = r2(Object.values(nilBy).reduce((a, b) => a + b, 0));

  // Table 12 — HSN summary (quantity in kg), split B2B / B2C.
  const hsnMap: Record<string, HsnRow> = {};
  let missingHsn = 0;
  for (const inv of active) {
    const b2b = !!regOf(inv);
    for (const item of inv.items) {
      const hsn = cleanHsn(item.hsnCode);
      if (!hsnFormatOk(hsn)) { missingHsn++; continue; }
      const s = splitLine(item);
      const k = `${b2b ? 'B2B' : 'B2C'}_${hsn}_${s.rt}`;
      const row = (hsnMap[k] ??= { b2b, hsn_sc: hsn, desc: item.product.slice(0, HSN_DESC_MAX).trim(), uqc: 'KGS', qty: 0, rt: s.rt, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 });
      row.qty += item.weight * item.quantity;
      row.txval += s.txval; row.iamt += s.iamt; row.camt += s.camt; row.samt += s.samt;
    }
  }
  if (missingHsn) warnings.push({ level: 'warning', message: `${missingHsn} invoice line(s) have no valid HSN code and are left out of the HSN summary.` });
  const hsnRows = Object.values(hsnMap)
    .map(r => ({ ...r, qty: r2(r.qty), txval: r2(r.txval), iamt: r2(r.iamt), camt: r2(r.camt), samt: r2(r.samt) }))
    .sort((a, b) => Number(b.b2b) - Number(a.b2b) || a.hsn_sc.localeCompare(b.hsn_sc) || a.rt - b.rt);
  const hsnJson = (rows: HsnRow[]) => rows.map(({ b2b: _b2b, ...r }, i) => ({ num: i + 1, ...r }));
  const hsn = hsnSplitFrom(fp)
    ? { hsn_b2b: hsnJson(hsnRows.filter(r => r.b2b)), hsn_b2c: hsnJson(hsnRows.filter(r => !r.b2b)) }
    : { data: hsnJson(mergeHsn(hsnRows)) };

  // Table 13 — documents issued (cancelled ones included).
  const docs = docIssueSummary(docInvoices);
  const doc_issue = {
    doc_det: docs.length ? [{
      doc_num: 1,
      docs: docs.map((d, i) => ({ num: i + 1, from: d.from, to: d.to, totnum: d.total, cancel: d.cancelled, net_issue: d.total - d.cancelled })),
    }] : [],
  };

  if (shortValue.length) {
    warnings.push({
      level: 'warning',
      message: `Invoice value is less than taxable value + GST on ${shortValue.join(', ')} (discount taken after GST). The portal may reject these — check them before uploading.`,
    });
  }
  if (!active.length) warnings.push({ level: 'info', message: 'No invoices in this period — this would be a nil return.' });

  const gstr1 = (stripEmpty({
    gstin, fp, version: GSTR1_VERSION, hash: 'hash',
    b2b: Object.values(b2bMap),
    b2cl: Object.values(b2clMap),
    b2cs,
    nil: nilInv.length ? { inv: nilInv } : undefined,
    hsn,
    doc_issue,
  }) ?? { gstin, fp }) as Record<string, unknown>;

  // GSTR-3B — Table 3.1 from the same invoices; Table 4 from the period's
  // purchase bills (all other ITC, 4A(5)); bills not claimed go in 4D.
  const outward = { txval: 0, iamt: 0, camt: 0, samt: 0 };
  for (const inv of active) {
    for (const item of inv.items) {
      const s = splitLine(item);
      if (!s.taxed) continue;
      outward.txval += s.txval; outward.iamt += s.iamt; outward.camt += s.camt; outward.samt += s.samt;
    }
  }
  const out = { txval: r2(outward.txval), iamt: r2(outward.iamt), camt: r2(outward.camt), samt: r2(outward.samt) };
  const zero4 = { iamt: 0, camt: 0, samt: 0, csamt: 0 };
  const periodPurchases = purchases.filter(b => {
    const [, mm, yyyy] = b.billDate.split('/').map(Number);
    return mm === month && yyyy === year;
  });
  const itc = purchaseItc(periodPurchases);
  const noGstinTax = periodPurchases.filter(b => b.itcEligible && !b.supplierGstin && b.cgstTotal + b.sgstTotal + b.igstTotal > 0);
  if (noGstinTax.length) {
    warnings.push({ level: 'warning', message: `Purchase bill(s) ${noGstinTax.map(b => b.billNo).join(', ')} have GST but no supplier GSTIN — not counted as ITC.` });
  }
  const gstr3b = {
    gstin, ret_period: fp, version: GSTR3B_VERSION, hash: 'hash',
    sup_details: {
      osup_det: { ...out, csamt: 0 },
      osup_zero: { txval: 0, iamt: 0, csamt: 0 },
      osup_nil_exmp: { txval: nilTotal },
      isup_rev: { txval: 0, ...zero4 },
      osup_nongst: { txval: 0 },
    },
    itc_elg: {
      itc_avl: [
        ...['IMPG', 'IMPS', 'ISRC', 'ISD'].map(ty => ({ ty, ...zero4 })),
        { ty: 'OTH', ...itc.eligible, csamt: 0 },
      ],
      itc_inelg: [{ ty: 'RUL', ...zero4 }, { ty: 'OTH', ...itc.ineligible, csamt: 0 }],
    },
    inward_sup: { isup_details: [{ ty: 'GST', inter: 0, intra: 0 }, { ty: 'NONGST', inter: 0, intra: 0 }] },
  };

  return {
    fp,
    counts: { total: inPeriod.length, reported: active.length, cancelled: docInvoices.length - active.length, test: test.length },
    b2b: { invoices: b2bCount, txval: r2(b2bTx), tax: r2(b2bTax) },
    b2cl: { invoices: b2clCount, txval: r2(b2clTx), tax: r2(b2clTax) },
    b2cs: { rows: b2cs.length, txval: r2(b2cs.reduce((a, r) => a + r.txval, 0)), tax: r2(b2cs.reduce((a, r) => a + r.iamt + r.camt + r.samt, 0)) },
    nil: { txval: nilTotal },
    hsnRows,
    docs,
    outward: out,
    itc,
    payable: setOff({ iamt: out.iamt, camt: out.camt, samt: out.samt }, itc.eligible),
    warnings,
    gstr1,
    gstr3b,
  };
}

/** Before the May 2025 return, B2B and B2C rows of the same HSN/rate/unit are one row. */
function mergeHsn(rows: HsnRow[]): HsnRow[] {
  const m = new Map<string, HsnRow>();
  for (const r of rows) {
    const k = `${r.hsn_sc}|${r.rt}|${r.uqc}`;
    const e = m.get(k);
    if (!e) { m.set(k, { ...r, b2b: false }); continue; }
    e.qty = r2(e.qty + r.qty); e.txval = r2(e.txval + r.txval); e.iamt = r2(e.iamt + r.iamt);
    e.camt = r2(e.camt + r.camt); e.samt = r2(e.samt + r.samt);
  }
  return [...m.values()];
}

/** HSN summary as CSV, in the GSTR-1 offline tool's Table 12 column order. */
export function hsnCsv(rows: HsnRow[]): string {
  const head = ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount', 'Type'];
  const esc = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = rows.map(r => [
    r.hsn_sc, r.desc, `${r.uqc}-KILOGRAMS`, r.qty, (r.txval + r.iamt + r.camt + r.samt).toFixed(2), r.rt,
    r.txval.toFixed(2), r.iamt.toFixed(2), r.camt.toFixed(2), r.samt.toFixed(2), '0.00', r.b2b ? 'B2B' : 'B2C',
  ].map(esc).join(','));
  return [head.join(','), ...lines].join('\n');
}
