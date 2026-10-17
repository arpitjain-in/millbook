import { ApiError, apiGet, apiPost, query } from './api';
import type { BusinessProfile, Customer, Invoice, PaymentReceipt } from '../types';

// Data access through the REST API. The API sends dates as YYYY-MM-DD; the
// screens show DD/MM/YYYY, so they are converted here, as db.ts does for
// Supabase rows. Functions that replace one in db.ts keep its name and
// arguments (the org id is unused: the API takes it from the session).

function fromApiDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function toApiDate(ddmmyyyy: string): string {
  const [d, m, y] = ddmmyyyy.split('/');
  return `${y}-${m}-${d}`;
}

// ─── Startup ──────────────────────────────────────────────────────────────────

/** What the app shell and the Dashboard need at startup, from one GET /bootstrap. */
export interface BootstrapData {
  businessProfile: BusinessProfile | null;
  priceList: Record<string, number>;
  reorderLevels: {
    raw: Record<string, number>;
    packaging: Record<string, number>;
    ready: Record<string, number>;
  };
  stock: {
    ready: Record<string, number>;
    packaging: Record<string, number>;
    raw: Record<string, number>;
  };
  todayInvoiceCount: number;
}

export function loadBootstrap(): Promise<BootstrapData> {
  return apiGet<BootstrapData>('/bootstrap');
}

/** Count of non-cancelled invoices on a date (DD/MM/YYYY), for the Sidebar badge. */
export async function countInvoicesForDate(dateDdMmYyyy: string): Promise<number> {
  const { count } = await apiGet<{ count: number }>(`/invoices/count?date=${toApiDate(dateDdMmYyyy)}`);
  return count;
}

// ─── Dashboard ────────────────────────────────────────────────────────────────

/** Every figure on the Dashboard, from one GET /dashboard. Cancelled invoices count nowhere. */
export interface DashboardData {
  date: string; // DD/MM/YYYY
  today: { revenue: number; cash: number; credit: number; invoiceCount: number };
  last7Days: { revenue: number; invoiceCount: number };
  /** 30 days, oldest first, ending today. */
  dailySales: { date: string; label: string; revenue: number; invoiceCount: number }[];
  todaySalesBySku: { skuId: string; product: string; variant: string; quantity: number; amount: number }[];
  recentInvoices: {
    id: string;
    invoiceNo: string;
    invoiceDate: string; // DD/MM/YYYY
    customerName: string;
    grandTotal: number;
    paymentMode: 'Cash' | 'Credit';
  }[];
  topDebtors: { customerId: string; name: string; firmName?: string; mobile: string; outstanding: number }[];
  readyStock: { skuId: string; quantity: number; status: 'adequate' | 'low' | 'out' }[];
}

export async function loadDashboard(): Promise<DashboardData> {
  const data = await apiGet<DashboardData>('/dashboard');
  return {
    ...data,
    date: fromApiDate(data.date),
    dailySales: data.dailySales.map(day => {
      const [y, m, d] = day.date.split('-').map(Number);
      return {
        ...day,
        date: fromApiDate(day.date),
        label: new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      };
    }),
    recentInvoices: data.recentInvoices.map(inv => ({ ...inv, invoiceDate: fromApiDate(inv.invoiceDate) })),
  };
}

// ─── Customers ────────────────────────────────────────────────────────────────

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const APP_DATE = /^\d{2}\/\d{2}\/\d{4}$/;

function toCustomer(customer: Customer): Customer {
  return ISO_DATE.test(customer.createdOn)
    ? { ...customer, createdOn: fromApiDate(customer.createdOn) }
    : customer;
}

export async function loadCustomersPaginated(
  _orgId: string,
  page: number,
  pageSize: number,
  search: string,
  showInactive: boolean,
): Promise<{ customers: Customer[]; totalCount: number }> {
  const data = await apiGet<{ items: Customer[]; totalCount: number }>(
    `/customers${query({ page, pageSize, search: search.trim(), includeInactive: showInactive || undefined })}`,
  );
  return { customers: data.items.map(toCustomer), totalCount: data.totalCount };
}

function toReceipt(receipt: PaymentReceipt): PaymentReceipt {
  return { ...receipt, date: fromApiDate(receipt.date) };
}

/** All payment receipts of one customer, newest first. */
export async function loadPaymentReceiptsForCustomer(
  _orgId: string,
  customerId: string,
): Promise<PaymentReceipt[]> {
  const data = await apiGet<{ items: PaymentReceipt[] }>(`/payments${query({ customerId })}`);
  return data.items.map(toReceipt);
}

/**
 * The customer and their non-cancelled invoices, from one GET
 * /customers/{id}/ledger. The invoices carry only what a ledger row shows:
 * id, number, date, time and grand total. Null when the customer does not exist.
 */
export async function loadCustomerWithInvoices(
  customerId: string,
): Promise<{ customer: Customer; invoices: Invoice[] } | null> {
  interface LedgerRow {
    kind: 'opening' | 'invoice' | 'payment';
    date: string;
    time: string;
    invoiceId?: string;
    invoiceNo?: string;
    debit: number;
  }
  let data: { customer: Customer; rows: LedgerRow[] };
  try {
    data = await apiGet(`/customers/${encodeURIComponent(customerId)}/ledger`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
  const customer = toCustomer(data.customer);
  const invoices = data.rows
    .filter(row => row.kind === 'invoice')
    .map(row => ({
      id: row.invoiceId,
      invoiceNo: row.invoiceNo,
      invoiceDate: fromApiDate(row.date),
      invoiceTime: row.time,
      customerId,
      customerSnapshot: customer,
      items: [],
      grandTotal: row.debit,
      cancelled: false,
    } as unknown as Invoice));
  return { customer, invoices };
}

// ─── Invoices and proformas ───────────────────────────────────────────────────

function toInvoice(invoice: Invoice): Invoice {
  return {
    ...invoice,
    invoiceDate: fromApiDate(invoice.invoiceDate),
    customerSnapshot: toCustomer(invoice.customerSnapshot),
  };
}

// The screens search dates as DD/MM/YYYY; the API matches an exact YYYY-MM-DD.
function toApiSearch(search: string): string {
  const text = search.trim();
  return APP_DATE.test(text) ? toApiDate(text) : text;
}

type PaymentFilter = 'All' | 'Cash' | 'Credit';

async function loadDocumentPage(
  path: string,
  params: Record<string, string | number | boolean | undefined>,
): Promise<{ invoices: Invoice[]; totalCount: number }> {
  const data = await apiGet<{ items: Invoice[]; totalCount: number }>(`${path}${query(params)}`);
  return { invoices: data.items.map(toInvoice), totalCount: data.totalCount };
}

export function loadInvoicesPage(
  _orgId: string,
  page: number,
  pageSize: number,
  search: string,
  paymentFilter: PaymentFilter,
  showCancelled: boolean,
): Promise<{ invoices: Invoice[]; totalCount: number }> {
  return loadDocumentPage('/invoices', {
    page,
    pageSize,
    search: toApiSearch(search),
    paymentMode: paymentFilter === 'All' ? undefined : paymentFilter,
    cancelled: showCancelled,
  });
}

export function loadProformaInvoicesPage(
  _orgId: string,
  page: number,
  pageSize: number,
  search: string,
  paymentFilter: PaymentFilter,
): Promise<{ invoices: Invoice[]; totalCount: number }> {
  return loadDocumentPage('/proformas', {
    page,
    pageSize,
    search: toApiSearch(search),
    paymentMode: paymentFilter === 'All' ? undefined : paymentFilter,
  });
}

async function findDocument(path: string): Promise<Invoice | null> {
  try {
    return toInvoice(await apiGet<Invoice>(path));
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

/** One invoice with its lines, or the proforma with that id. Null when neither exists. */
export async function getInvoiceById(_orgId: string, id: string): Promise<Invoice | null> {
  const key = encodeURIComponent(id);
  return (await findDocument(`/invoices/${key}`)) ?? (await findDocument(`/proformas/${key}`));
}

/**
 * All-time revenue of the non-cancelled invoices. The API checks the PIN
 * itself: the PIN is exchanged for a short-lived elevation token first.
 */
export async function getInvoiceTotalRevenue(pin: string): Promise<number> {
  const { elevationToken } = await apiPost<{ elevationToken: string }>('/auth/pin/verify', { pin });
  const { totalRevenue } = await apiGet<{ totalRevenue: number }>(
    '/invoices/revenue-total',
    { 'X-Elevation-Token': elevationToken },
  );
  return totalRevenue;
}
