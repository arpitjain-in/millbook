// ─── Demo Mode – localStorage-backed Data Access Layer ───────────────────────
// All data is stored in localStorage under the key prefix `demo_vyaparimay_` (kept for backward compatibility with existing demo data).
// Nothing is sent to Supabase. Data resets when the user clicks "Reset Demo".
// ─────────────────────────────────────────────────────────────────────────────

import type {
  BusinessProfile,
  Customer,
  Invoice,
  OrderItem,
  PaymentReceipt,
  PackagingEntry,
  ProductionLog,
  StockTransaction,
  ReadyStockTransaction,
  Expense,
  PurchaseBill,
  Employee,
  EmployeeLeave,
  EmployeeAdvance,
  SalaryRecord,
} from '../types';
import { DEFAULT_PRICES, PACKAGING_MATERIALS, PRODUCTS } from '../data/products';
import { parseDDMMYYYY } from '../utils/format';

export const FIXED_ORG_ID = '00000000-0000-0000-0000-000000000001';

const P = 'demo_vyaparimay_'; // localStorage key prefix

function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(P + key);
    return raw !== null ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function lsSet<T>(key: string, val: T): void {
  localStorage.setItem(P + key, JSON.stringify(val));
}

// ─── Seed data (loaded once, on first demo run) ───────────────────────────────

const SEED_BUSINESS: BusinessProfile = {
  name: 'Shikharji Foods (Demo)',
  address1: '123, Test Market, Near Bus Stand',
  city: 'Jaipur',
  state: 'Rajasthan',
  pinCode: '302001',
  gstin: '08AAAAA0000A1Z5',
  fssai: '12345678901234',
  udyam: 'UDYAM-RJ-17-0000001',
  mobile: '9999999999',
  email: 'demo@shikharji.com',
  tagline: 'DEMO MODE – changes are not saved to production',
  bankName: 'State Bank of India',
  accountNo: '00000000000001',
  ifscCode: 'SBIN0000001',
  upiId: 'demo@sbi',
  gstEnabled: true,
};

const TODAY = new Date();
const fmt = (d: Date) =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

const SEED_CUSTOMERS: Customer[] = [
  {
    id: 'CUST-001',
    name: 'Ramesh Kumar',
    firmName: 'Ramesh Kirana Store',
    mobile: '9876543210',
    address1: 'Shop 5, Gandhi Market',
    city: 'Jaipur',
    state: 'Rajasthan',
    pinCode: '302001',
    customerType: 'Retailer',
    creditLimit: 50000,
    paymentTerms: '30 Days',
    openingBalance: 0,
    createdOn: '01/01/2026',
    active: true,
  },
  {
    id: 'CUST-002',
    name: 'Suresh Agarwal',
    firmName: 'Agarwal Wholesale Co.',
    mobile: '9988776655',
    address1: 'Plot 12, RIICO Industrial Area',
    city: 'Jodhpur',
    state: 'Rajasthan',
    customerType: 'Wholesaler',
    creditLimit: 200000,
    paymentTerms: '15 Days',
    openingBalance: 5000,
    createdOn: '15/02/2026',
    active: true,
  },
  {
    id: 'CUST-003',
    name: 'Priya Sharma',
    mobile: '9001122334',
    address1: 'Flat 7B, Green Colony',
    city: 'Ajmer',
    state: 'Rajasthan',
    customerType: 'Direct Consumer',
    creditLimit: 5000,
    paymentTerms: 'Cash',
    openingBalance: 0,
    createdOn: fmt(TODAY),
    active: true,
  },
];

const SEED_RAW_STOCK: Record<string, number> = {
  'RM-WF': 2000,
  'RM-BS': 800,
  'RM-DL': 400,
  'RM-BR': 500,
};

const SEED_PACKAGING_STOCK: Record<string, number> = Object.fromEntries(
  PACKAGING_MATERIALS.map((m) => [m.id, 100]),
);

const SEED_READY_STOCK: Record<string, number> = {
  'WF-26K': 25,
  'WF-25K': 10,
  'WF-5P': 60,
  'WF-10P': 30,
  'WF-5H': 20,
  'WF-10H': 15,
  'BS-40K': 8,
  'BS-500G': 200,
  'DL-500G': 150,
  'BR-40K': 12,
};

function seedIfNeeded(): void {
  if (lsGet<boolean>('seeded', false)) return;

  lsSet('business_profile', SEED_BUSINESS);
  lsSet('customers', SEED_CUSTOMERS);
  lsSet('customer_seq', SEED_CUSTOMERS.length);
  lsSet('invoices', []);
  lsSet('payment_receipts', []);
  lsSet('receipt_seq', 0);
  lsSet('packaging_entries', []);
  lsSet('packaging_stock', SEED_PACKAGING_STOCK);
  lsSet('production_logs', []);
  lsSet('raw_material_stock', SEED_RAW_STOCK);
  lsSet('ready_stock', SEED_READY_STOCK);
  lsSet('stock_transactions', []);
  lsSet('ready_stock_transactions', []);
  lsSet('price_list', DEFAULT_PRICES);
  lsSet('reorder_levels', { raw: {}, packaging: {}, ready: {} });
  lsSet('seeded', true);
}

/** Wipes all demo localStorage keys and re-seeds. Call from the UI "Reset" button. */
export function resetDemoData(): void {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(P));
  keys.forEach((k) => localStorage.removeItem(k));
  seedIfNeeded();
}

// ─── Auth (no-op — always returns a fixed demo user) ─────────────────────────

export async function initializeCatalog(_orgId: string): Promise<void> {
  // Demo mode uses localStorage and TypeScript arrays — no DB catalog to sync.
}

export async function initAuth(): Promise<string> {
  seedIfNeeded();
  return 'demo-user-id';
}

export async function signOut(): Promise<void> {
  // In demo mode sign-out just reloads the page; data stays in localStorage.
  window.location.reload();
}

export async function getOrCreateOrg(_userId: string): Promise<string> {
  return FIXED_ORG_ID;
}

// ─── Business Profile ─────────────────────────────────────────────────────────

export async function loadBusinessProfile(
  _orgId: string,
): Promise<BusinessProfile | null> {
  return lsGet<BusinessProfile | null>('business_profile', null);
}

export async function saveBusinessProfile(
  _orgId: string,
  profile: BusinessProfile,
): Promise<void> {
  lsSet('business_profile', profile);
}

// ─── Customers ────────────────────────────────────────────────────────────────

export async function loadCustomers(
  _orgId: string,
): Promise<{ customers: Customer[]; seq: number }> {
  const customers = lsGet<Customer[]>('customers', []);
  const seq = lsGet<number>('customer_seq', 0);
  return { customers, seq };
}

export async function saveCustomer(
  _orgId: string,
  customer: Customer,
  seq: number,
): Promise<void> {
  const customers = lsGet<Customer[]>('customers', []);
  const idx = customers.findIndex((c) => c.id === customer.id);
  if (idx >= 0) customers[idx] = customer;
  else customers.push(customer);
  lsSet('customers', customers);
  lsSet('customer_seq', seq);
}

export async function updateCustomerInDb(
  _orgId: string,
  customerId: string,
  data: Partial<Customer>,
): Promise<void> {
  const customers = lsGet<Customer[]>('customers', []);
  const idx = customers.findIndex((c) => c.id === customerId);
  if (idx >= 0) customers[idx] = { ...customers[idx], ...data };
  lsSet('customers', customers);
}

// ─── Invoices ─────────────────────────────────────────────────────────────────

export async function loadInvoices(_orgId: string): Promise<Invoice[]> {
  return lsGet<Invoice[]>('invoices', []);
}

/** Demo-mode mirror of the real db's loadInvoicesForCustomer — see there. */
export async function loadInvoicesForCustomer(_orgId: string, customerId: string): Promise<Invoice[]> {
  return lsGet<Invoice[]>('invoices', []).filter(inv => inv.customerId === customerId);
}

/** Demo-mode mirror of the real db's loadInvoicesSince — see there. */
export async function loadInvoicesSince(_orgId: string, sinceDateDdMmYyyy: string): Promise<Invoice[]> {
  const since = parseDDMMYYYY(sinceDateDdMmYyyy);
  return lsGet<Invoice[]>('invoices', [])
    .filter(inv => parseDDMMYYYY(inv.invoiceDate) >= since)
    .sort((a, b) => parseDDMMYYYY(b.invoiceDate) - parseDDMMYYYY(a.invoiceDate));
}

/** Demo-mode mirror of the real db's loadRecentInvoices — see there. */
export async function loadRecentInvoices(_orgId: string, limit: number): Promise<Invoice[]> {
  return lsGet<Invoice[]>('invoices', [])
    .filter(inv => !inv.cancelled)
    .sort((a, b) => parseDDMMYYYY(b.invoiceDate) - parseDDMMYYYY(a.invoiceDate))
    .slice(0, limit);
}

/** Demo-mode mirror of the real db's loadInvoicesForDate — see there. */
export async function loadInvoicesForDate(_orgId: string, dateDdMmYyyy: string): Promise<Invoice[]> {
  return lsGet<Invoice[]>('invoices', []).filter(inv => inv.invoiceDate === dateDdMmYyyy);
}

function customerOutstandingAsOf(asOfOrd: number | null): Record<string, number> {
  const customers = lsGet<Customer[]>('customers', []);
  const invoices = lsGet<Invoice[]>('invoices', []);
  const receipts = lsGet<PaymentReceipt[]>('payment_receipts', []);
  const result: Record<string, number> = {};
  for (const c of customers) {
    const invoiced = invoices
      .filter(inv => inv.customerId === c.id && !inv.cancelled && (asOfOrd === null || parseDDMMYYYY(inv.invoiceDate) <= asOfOrd))
      .reduce((s, inv) => s + inv.grandTotal, 0);
    const paid = receipts
      .filter(r => r.customerId === c.id && (asOfOrd === null || parseDDMMYYYY(r.date) <= asOfOrd))
      .reduce((s, r) => s + r.amount, 0);
    result[c.id] = c.openingBalance + invoiced - paid;
  }
  return result;
}

/** Demo-mode mirror of the real db's getCustomerOutstanding — see there. */
export async function getCustomerOutstanding(_orgId: string): Promise<Record<string, number>> {
  return customerOutstandingAsOf(null);
}

/** Demo-mode mirror of the real db's getCustomerOutstandingAsOf — see there. */
export async function getCustomerOutstandingAsOf(_orgId: string, asOfDateDdMmYyyy: string): Promise<Record<string, number>> {
  return customerOutstandingAsOf(parseDDMMYYYY(asOfDateDdMmYyyy));
}

/** Demo-mode mirror of the real db's getCustomerLastActivity — see there. */
export async function getCustomerLastActivity(
  _orgId: string,
): Promise<Record<string, { lastInvoiceDate: string | null; lastPaymentDate: string | null }>> {
  const customers = lsGet<Customer[]>('customers', []);
  const invoices = lsGet<Invoice[]>('invoices', []);
  const receipts = lsGet<PaymentReceipt[]>('payment_receipts', []);
  const result: Record<string, { lastInvoiceDate: string | null; lastPaymentDate: string | null }> = {};
  for (const c of customers) {
    const custInvoices = invoices.filter(inv => inv.customerId === c.id && !inv.cancelled);
    const custReceipts = receipts.filter(r => r.customerId === c.id);
    const lastInvoiceDate = custInvoices.length > 0
      ? custInvoices.reduce((latest, inv) => parseDDMMYYYY(inv.invoiceDate) > parseDDMMYYYY(latest) ? inv.invoiceDate : latest, custInvoices[0].invoiceDate)
      : null;
    const lastPaymentDate = custReceipts.length > 0
      ? custReceipts.reduce((latest, r) => parseDDMMYYYY(r.date) > parseDDMMYYYY(latest) ? r.date : latest, custReceipts[0].date)
      : null;
    result[c.id] = { lastInvoiceDate, lastPaymentDate };
  }
  return result;
}

/** Demo-mode mirror of the real db's loadInvoicesInRange — see there. */
export async function loadInvoicesInRange(_orgId: string, fromDateDdMmYyyy: string, toDateDdMmYyyy: string): Promise<Invoice[]> {
  const from = parseDDMMYYYY(fromDateDdMmYyyy);
  const to = parseDDMMYYYY(toDateDdMmYyyy);
  return lsGet<Invoice[]>('invoices', [])
    .filter(inv => { const ord = parseDDMMYYYY(inv.invoiceDate); return ord >= from && ord <= to; })
    .sort((a, b) => parseDDMMYYYY(b.invoiceDate) - parseDDMMYYYY(a.invoiceDate));
}

/** Demo-mode mirror of the real db's loadInvoiceNumbers — see there. */
export async function loadInvoiceNumbers(_orgId: string): Promise<string[]> {
  return lsGet<Invoice[]>('invoices', []).map(inv => inv.invoiceNo);
}

/** Demo-mode mirror of the real db's getInvoiceById — see there. */
export async function getInvoiceById(_orgId: string, id: string): Promise<Invoice | null> {
  return lsGet<Invoice[]>('invoices', []).find(inv => inv.id === id) ?? null;
}

/** Demo-mode mirror of the real db's countInvoicesForDate — see there. */
export async function countInvoicesForDate(_orgId: string, dateDdMmYyyy: string): Promise<number> {
  return lsGet<Invoice[]>('invoices', [])
    .filter(inv => inv.invoiceDate === dateDdMmYyyy && !inv.cancelled).length;
}

/** Demo-mode mirror of the real db's getInvoiceTotalRevenue — see there. */
export async function getInvoiceTotalRevenue(_orgId: string): Promise<number> {
  return lsGet<Invoice[]>('invoices', [])
    .filter(inv => !inv.cancelled)
    .reduce((s, inv) => s + inv.grandTotal, 0);
}

/** Client-side stand-in for the real db's server-side paginated query. */
export async function loadInvoicesPage(
  _orgId: string,
  page: number,
  pageSize: number,
  search: string,
  paymentFilter: 'All' | 'Cash' | 'Credit',
  showCancelled: boolean,
): Promise<{ invoices: Invoice[]; totalCount: number }> {
  const q = search.trim().toLowerCase();
  const filtered = lsGet<Invoice[]>('invoices', [])
    .filter((inv) => (showCancelled ? inv.cancelled : !inv.cancelled))
    .filter((inv) => paymentFilter === 'All' || inv.paymentMode === paymentFilter)
    .filter((inv) => !q || (
      inv.invoiceNo.toLowerCase().includes(q) ||
      inv.customerSnapshot.name.toLowerCase().includes(q) ||
      inv.customerSnapshot.mobile.includes(q) ||
      inv.invoiceDate.includes(q)
    ))
    .sort((a, b) => {
      const d = parseDDMMYYYY(b.invoiceDate) - parseDDMMYYYY(a.invoiceDate);
      return d !== 0 ? d : b.invoiceNo.localeCompare(a.invoiceNo);
    });
  const from = (page - 1) * pageSize;
  return { invoices: filtered.slice(from, from + pageSize), totalCount: filtered.length };
}

export async function saveInvoice(
  _orgId: string,
  invoice: Invoice,
  items: OrderItem[],
  readyStockTxns: ReadyStockTransaction[],
  newReadyStock: Record<string, number>,
): Promise<void> {
  // Store invoice with items embedded
  const invoices = lsGet<Invoice[]>('invoices', []);
  invoices.push({ ...invoice, items });
  lsSet('invoices', invoices);

  // Persist ready-stock side effects
  if (readyStockTxns.length > 0) {
    const txns = lsGet<ReadyStockTransaction[]>('ready_stock_transactions', []);
    txns.push(...readyStockTxns);
    lsSet('ready_stock_transactions', txns);
  }
  const currentReadyStock = lsGet<Record<string, number>>('ready_stock', {});
  lsSet('ready_stock', { ...currentReadyStock, ...newReadyStock });
}

export async function cancelInvoiceInDb(
  _orgId: string,
  invoiceId: string,
  restorationTxns: ReadyStockTransaction[],
  newReadyStock: Record<string, number>,
): Promise<void> {
  const invoices = lsGet<Invoice[]>('invoices', []);
  const idx = invoices.findIndex((inv) => inv.id === invoiceId);
  if (idx >= 0) invoices[idx] = { ...invoices[idx], cancelled: true };
  lsSet('invoices', invoices);

  if (restorationTxns.length > 0) {
    const txns = lsGet<ReadyStockTransaction[]>('ready_stock_transactions', []);
    lsSet('ready_stock_transactions', [...txns, ...restorationTxns]);
    const currentReadyStock = lsGet<Record<string, number>>('ready_stock', {});
    lsSet('ready_stock', { ...currentReadyStock, ...newReadyStock });
  }
}

export async function updateInvoicePaymentModeInDb(
  _orgId: string,
  invoiceId: string,
  paymentMode: 'Cash' | 'Credit',
): Promise<void> {
  const invoices = lsGet<Invoice[]>('invoices', []);
  const idx = invoices.findIndex((inv) => inv.id === invoiceId);
  if (idx >= 0) invoices[idx] = { ...invoices[idx], paymentMode };
  lsSet('invoices', invoices);
}


// ─── Proforma Invoices ─────────────────────────────────────────────────────────

export async function loadProformaInvoices(_orgId: string): Promise<Invoice[]> {
  return lsGet<Invoice[]>('proforma_invoices', []);
}

/** Client-side stand-in for the real db's server-side paginated query. */
export async function loadProformaInvoicesPage(
  _orgId: string,
  page: number,
  pageSize: number,
  search: string,
  paymentFilter: 'All' | 'Cash' | 'Credit',
): Promise<{ invoices: Invoice[]; totalCount: number }> {
  const q = search.trim().toLowerCase();
  const filtered = lsGet<Invoice[]>('proforma_invoices', [])
    .filter((inv) => paymentFilter === 'All' || inv.paymentMode === paymentFilter)
    .filter((inv) => !q || (
      inv.invoiceNo.toLowerCase().includes(q) ||
      inv.customerSnapshot.name.toLowerCase().includes(q) ||
      inv.customerSnapshot.mobile.includes(q) ||
      inv.invoiceDate.includes(q)
    ))
    .sort((a, b) => {
      const d = parseDDMMYYYY(b.invoiceDate) - parseDDMMYYYY(a.invoiceDate);
      return d !== 0 ? d : b.invoiceNo.localeCompare(a.invoiceNo);
    });
  const from = (page - 1) * pageSize;
  return { invoices: filtered.slice(from, from + pageSize), totalCount: filtered.length };
}

export async function saveProformaInvoice(_orgId: string, invoice: Invoice): Promise<void> {
  const proformas = lsGet<Invoice[]>('proforma_invoices', []);
  proformas.push(invoice);
  lsSet('proforma_invoices', proformas);
}

// ─── Payment Receipts ─────────────────────────────────────────────────────────

export async function loadPaymentReceipts(
  _orgId: string,
): Promise<{ receipts: PaymentReceipt[]; seq: number }> {
  const receipts = lsGet<PaymentReceipt[]>('payment_receipts', []);
  const seq = lsGet<number>('receipt_seq', 0);
  return { receipts, seq };
}

/** Demo-mode mirror of the real db's loadPaymentReceiptsForCustomer — see there. */
export async function loadPaymentReceiptsForCustomer(_orgId: string, customerId: string): Promise<PaymentReceipt[]> {
  return lsGet<PaymentReceipt[]>('payment_receipts', []).filter(r => r.customerId === customerId);
}

/** Demo-mode mirror of the real db's loadPaymentReceiptsInRange — see there. */
export async function loadPaymentReceiptsInRange(_orgId: string, fromDateDdMmYyyy: string, toDateDdMmYyyy: string): Promise<PaymentReceipt[]> {
  const from = parseDDMMYYYY(fromDateDdMmYyyy);
  const to = parseDDMMYYYY(toDateDdMmYyyy);
  return lsGet<PaymentReceipt[]>('payment_receipts', [])
    .filter(r => { const ord = parseDDMMYYYY(r.date); return ord >= from && ord <= to; })
    .sort((a, b) => parseDDMMYYYY(b.date) - parseDDMMYYYY(a.date));
}

/** Demo-mode mirror of the real db's loadPaymentReceiptIds — see there. */
export async function loadPaymentReceiptIds(_orgId: string): Promise<string[]> {
  return lsGet<PaymentReceipt[]>('payment_receipts', []).map(r => r.id);
}

export async function savePaymentReceipt(
  _orgId: string,
  receipt: PaymentReceipt,
): Promise<void> {
  const receipts = lsGet<PaymentReceipt[]>('payment_receipts', []);
  receipts.push(receipt);
  lsSet('payment_receipts', receipts);

  const seq = parseInt(receipt.id.replace('REC-', ''), 10) || 0;
  const prev = lsGet<number>('receipt_seq', 0);
  lsSet('receipt_seq', Math.max(prev, seq));
}

export async function updatePaymentReceiptInDb(
  _orgId: string,
  receiptId: string,
  data: Pick<PaymentReceipt, 'date' | 'amount' | 'mode' | 'referenceNo' | 'notes'>,
): Promise<void> {
  const receipts = lsGet<PaymentReceipt[]>('payment_receipts', []);
  const idx = receipts.findIndex(r => r.id === receiptId);
  if (idx >= 0) receipts[idx] = { ...receipts[idx], ...data };
  lsSet('payment_receipts', receipts);
}

// ─── Packaging Entries ────────────────────────────────────────────────────────

export async function loadPackagingEntries(
  _orgId: string,
): Promise<PackagingEntry[]> {
  return lsGet<PackagingEntry[]>('packaging_entries', []);
}

export async function savePackagingEntry(
  _orgId: string,
  entry: PackagingEntry,
  newStock: number,
): Promise<void> {
  const entries = lsGet<PackagingEntry[]>('packaging_entries', []);
  entries.push(entry);
  lsSet('packaging_entries', entries);

  const stock = lsGet<Record<string, number>>('packaging_stock', {});
  stock[entry.materialId] = newStock;
  lsSet('packaging_stock', stock);
}

export async function saveRecalculatedPackagingStock(
  _orgId: string,
  balances: { materialId: string; quantity: number }[],
): Promise<void> {
  const stock = lsGet<Record<string, number>>('packaging_stock', {});
  for (const b of balances) stock[b.materialId] = b.quantity;
  lsSet('packaging_stock', stock);
}

export async function clearAllPackagingData(_orgId: string): Promise<void> {
  lsSet('packaging_entries', []);
  lsSet('packaging_stock', {});
}

// ─── Production Logs ──────────────────────────────────────────────────────────

export async function loadProductionLogs(_orgId: string): Promise<ProductionLog[]> {
  return lsGet<ProductionLog[]>('production_logs', []);
}

export async function saveProductionLog(
  _orgId: string,
  log: ProductionLog,
): Promise<void> {
  const logs = lsGet<ProductionLog[]>('production_logs', []);
  logs.push(log);
  lsSet('production_logs', logs);
}

// ─── Stock Data ───────────────────────────────────────────────────────────────

export async function loadStockData(_orgId: string): Promise<{
  rawMaterialStock: Record<string, number>;
  packagingStock: Record<string, number>;
  readyStock: Record<string, number>;
  stockTransactions: StockTransaction[];
  readyStockTransactions: ReadyStockTransaction[];
}> {
  return {
    rawMaterialStock: lsGet<Record<string, number>>('raw_material_stock', {}),
    packagingStock: lsGet<Record<string, number>>('packaging_stock', {}),
    readyStock: lsGet<Record<string, number>>('ready_stock', {}),
    stockTransactions: lsGet<StockTransaction[]>('stock_transactions', []),
    readyStockTransactions: lsGet<ReadyStockTransaction[]>('ready_stock_transactions', []),
  };
}

export async function saveStockTransaction(
  _orgId: string,
  txn: StockTransaction,
  newStockQty: number,
): Promise<void> {
  const txns = lsGet<StockTransaction[]>('stock_transactions', []);
  txns.push(txn);
  lsSet('stock_transactions', txns);

  const stockKey = txn.itemType === 'raw' ? 'raw_material_stock' : 'packaging_stock';
  const stock = lsGet<Record<string, number>>(stockKey, {});
  stock[txn.itemId] = newStockQty;
  lsSet(stockKey, stock);
}

export async function saveReadyStockTransaction(
  _orgId: string,
  txn: ReadyStockTransaction,
): Promise<void> {
  const txns = lsGet<ReadyStockTransaction[]>('ready_stock_transactions', []);
  txns.push(txn);
  lsSet('ready_stock_transactions', txns);

  const stock = lsGet<Record<string, number>>('ready_stock', {});
  stock[txn.skuId] = txn.newStock;
  lsSet('ready_stock', stock);
}

export async function updateReadyStockTransactionInDb(
  _orgId: string,
  txn: ReadyStockTransaction,
): Promise<void> {
  const txns = lsGet<ReadyStockTransaction[]>('ready_stock_transactions', []);
  const idx = txns.findIndex((t) => t.id === txn.id);
  if (idx >= 0) txns[idx] = { ...txns[idx], quantity: txn.quantity, newStock: txn.newStock, reason: txn.reason };
  lsSet('ready_stock_transactions', txns);

  const stock = lsGet<Record<string, number>>('ready_stock', {});
  stock[txn.skuId] = txn.newStock;
  lsSet('ready_stock', stock);
}

export async function deleteReadyStockTransactionInDb(
  _orgId: string,
  txnId: string,
  skuId: string,
  newCurrentStock: number,
): Promise<void> {
  const txns = lsGet<ReadyStockTransaction[]>('ready_stock_transactions', []);
  lsSet('ready_stock_transactions', txns.filter((t) => t.id !== txnId));

  const stock = lsGet<Record<string, number>>('ready_stock', {});
  stock[skuId] = newCurrentStock;
  lsSet('ready_stock', stock);
}

// ─── Price List ───────────────────────────────────────────────────────────────

export async function loadPriceList(_orgId: string): Promise<Record<string, number>> {
  return lsGet<Record<string, number>>('price_list', {});
}

export async function savePrice(
  _orgId: string,
  skuId: string,
  rate: number,
): Promise<void> {
  const prices = lsGet<Record<string, number>>('price_list', {});
  prices[skuId] = rate;
  lsSet('price_list', prices);
}

// ─── Reorder Levels ───────────────────────────────────────────────────────────

export async function loadReorderLevels(_orgId: string): Promise<{
  raw: Record<string, number>;
  packaging: Record<string, number>;
  ready: Record<string, number>;
}> {
  return lsGet('reorder_levels', { raw: {}, packaging: {}, ready: {} });
}

export async function saveReorderLevel(
  _orgId: string,
  category: 'raw' | 'packaging' | 'ready',
  itemId: string,
  level: number,
): Promise<void> {
  const levels = lsGet<{
    raw: Record<string, number>;
    packaging: Record<string, number>;
    ready: Record<string, number>;
  }>('reorder_levels', { raw: {}, packaging: {}, ready: {} });
  levels[category][itemId] = level;
  lsSet('reorder_levels', levels);
}

// ─── Purchase Bills ───────────────────────────────────────────────────────────

export async function loadPurchaseBillsInRange(_orgId: string, fromDdMmYyyy: string, toDdMmYyyy: string): Promise<PurchaseBill[]> {
  const from = parseDDMMYYYY(fromDdMmYyyy);
  const to = parseDDMMYYYY(toDdMmYyyy);
  return lsGet<PurchaseBill[]>('purchase_bills', [])
    .filter(b => { const d = parseDDMMYYYY(b.billDate); return d >= from && d <= to; })
    .sort((a, b) => parseDDMMYYYY(b.billDate) - parseDDMMYYYY(a.billDate));
}

export async function savePurchaseBill(_orgId: string, bill: PurchaseBill): Promise<void> {
  const bills = lsGet<PurchaseBill[]>('purchase_bills', []).filter(b => b.id !== bill.id);
  bills.push(bill);
  lsSet('purchase_bills', bills);
}

export async function deletePurchaseBill(_orgId: string, id: string): Promise<void> {
  lsSet('purchase_bills', lsGet<PurchaseBill[]>('purchase_bills', []).filter(b => b.id !== id));
}

// ─── Expenses ──────────────────────────────────────────────────────────────────

export async function loadExpenses(_orgId: string): Promise<Expense[]> {
  return lsGet('expenses', []);
}

export async function saveExpense(
  _orgId: string,
  id: string,
  amount: number,
  date: string,
  time: string,
  notes: string,
  createdBy: string,
): Promise<void> {
  const expenses = lsGet<Expense[]>('expenses', []);
  expenses.push({ id, amount, date, time, notes, createdBy, createdAt: new Date().toISOString() });
  lsSet('expenses', expenses);
}

export async function deleteExpense(id: string): Promise<void> {
  const expenses = lsGet<Expense[]>('expenses', []);
  const index = expenses.findIndex((e) => e.id === id);
  if (index >= 0) {
    expenses.splice(index, 1);
    lsSet('expenses', expenses);
  }
}

// ─── Employees ────────────────────────────────────────────────────────────────

export async function loadEmployees(_orgId: string): Promise<Employee[]> {
  return lsGet('employees', []);
}

export async function saveEmployee(_orgId: string, employee: Employee): Promise<void> {
  const employees = lsGet<Employee[]>('employees', []);
  employees.push(employee);
  lsSet('employees', employees);
}

export async function updateEmployee(
  id: string,
  data: Partial<Pick<Employee, 'name' | 'role' | 'monthlySalary' | 'isActive'>>,
): Promise<void> {
  const employees = lsGet<Employee[]>('employees', []);
  const idx = employees.findIndex(e => e.id === id);
  if (idx >= 0) {
    employees[idx] = { ...employees[idx], ...data };
    lsSet('employees', employees);
  }
}

// Mirrors the FK on delete cascade used in the real DB.
export async function deleteEmployee(id: string): Promise<void> {
  lsSet('employees', lsGet<Employee[]>('employees', []).filter(e => e.id !== id));
  lsSet('employee_leaves', lsGet<EmployeeLeave[]>('employee_leaves', []).filter(l => l.employeeId !== id));
  lsSet('employee_advances', lsGet<EmployeeAdvance[]>('employee_advances', []).filter(a => a.employeeId !== id));
  lsSet('salary_records', lsGet<SalaryRecord[]>('salary_records', []).filter(r => r.employeeId !== id));
}

// ─── Employee Leaves ──────────────────────────────────────────────────────────

export async function loadEmployeeLeaves(_orgId: string): Promise<EmployeeLeave[]> {
  return lsGet('employee_leaves', []);
}

export async function saveEmployeeLeave(_orgId: string, leave: EmployeeLeave): Promise<void> {
  const leaves = lsGet<EmployeeLeave[]>('employee_leaves', []);
  leaves.push(leave);
  lsSet('employee_leaves', leaves);
}

export async function deleteEmployeeLeave(id: string): Promise<void> {
  const leaves = lsGet<EmployeeLeave[]>('employee_leaves', []);
  const idx = leaves.findIndex(l => l.id === id);
  if (idx >= 0) {
    leaves.splice(idx, 1);
    lsSet('employee_leaves', leaves);
  }
}

// ─── Employee Advances ────────────────────────────────────────────────────────

export async function loadEmployeeAdvances(_orgId: string): Promise<EmployeeAdvance[]> {
  return lsGet('employee_advances', []);
}

export async function saveEmployeeAdvance(_orgId: string, advance: EmployeeAdvance): Promise<void> {
  const advances = lsGet<EmployeeAdvance[]>('employee_advances', []);
  advances.push(advance);
  lsSet('employee_advances', advances);
}

export async function deleteEmployeeAdvance(id: string): Promise<void> {
  const advances = lsGet<EmployeeAdvance[]>('employee_advances', []);
  const idx = advances.findIndex(a => a.id === id);
  if (idx >= 0) {
    advances.splice(idx, 1);
    lsSet('employee_advances', advances);
  }
}

// ─── Salary Records ───────────────────────────────────────────────────────────

export async function loadSalaryRecords(_orgId: string): Promise<SalaryRecord[]> {
  return lsGet('salary_records', []);
}

export async function upsertSalaryRecord(_orgId: string, record: SalaryRecord): Promise<void> {
  const records = lsGet<SalaryRecord[]>('salary_records', []);
  const idx = records.findIndex(r => r.employeeId === record.employeeId && r.month === record.month);
  if (idx >= 0) {
    records[idx] = record;
  } else {
    records.push(record);
  }
  lsSet('salary_records', records);
}

// ─── Unused by demo but referenced generically ────────────────────────────────
// These satisfy the full type surface of db.ts so the store can swap freely.
export const _demoProducts = PRODUCTS; // exported to keep import used
