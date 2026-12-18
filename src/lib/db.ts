// ─── Millbook – Supabase Data Access Layer ─────────────────────────────────
// All DB ↔ App type conversions live here.
// snake_case (DB) ↔ camelCase (App)
// DB dates: YYYY-MM-DD  ↔  App dates: DD/MM/YYYY
// DB times: HH:MM:SS    ↔  App times: HH:MM
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from './supabase';
import type {
  BusinessProfile,
  PurchaseBill,
  PurchaseItem,
  Customer,
  Invoice,
  OrderItem,
  PaymentReceipt,
  PackagingEntry,
  ProductionLog,
  StockTransaction,
  ReadyStockTransaction,
  Expense,
  Employee,
  EmployeeLeave,
  EmployeeAdvance,
  SalaryRecord,
} from '../types';
import { PRODUCTS, PACKAGING_MATERIALS } from '../data/products';

// ─── Date / Time helpers ──────────────────────────────────────────────────────

function toDbDate(ddmmyyyy: string): string {
  const [dd, mm, yyyy] = ddmmyyyy.split('/');
  return `${yyyy}-${mm}-${dd}`;
}

function fromDbDate(isoDate: string): string {
  const [yyyy, mm, dd] = isoDate.split('T')[0].split('-');
  return `${dd}/${mm}/${yyyy}`;
}

/** PostgreSQL time columns may come back as "HH:MM:SS" — strip seconds. */
function fromDbTime(t: string): string {
  return t.substring(0, 5);
}

/** Convert a full DD/MM/YYYY string to ISO YYYY-MM-DD, or null if not a full valid date. */
function ddmmyyyyToIso(s: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  return `${yyyy}-${mm}-${dd}`;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
// Auth uses Supabase email OTP. RLS is disabled; a fixed org is shared.

export const FIXED_ORG_ID = '00000000-0000-0000-0000-000000000001';

/**
 * Ensures every SKU and packaging material defined in the app's local catalog
 * exists as a row in the database.  Uses ON CONFLICT DO NOTHING so existing
 * global (org_id = null) rows are never overwritten — only genuinely missing
 * rows are inserted (with org_id = orgId so the authenticated user's RLS
 * policy allows the write).
 *
 * This is a safety net for catalog migrations that were added after the DB
 * was first seeded (e.g. the Bran 40 kg bag added in May 2026).
 */
export async function initializeCatalog(orgId: string): Promise<void> {
  // 1. Packaging materials — must be inserted before SKUs (FK dependency)
  const pkgRows = PACKAGING_MATERIALS.map((m) => ({
    id: m.id,
    org_id: orgId,
    name: m.name,
    used_for: m.usedFor,
  }));
  const { error: pkgErr } = await supabase
    .from('packaging_materials')
    .upsert(pkgRows, { onConflict: 'id', ignoreDuplicates: true });
  if (pkgErr) throw pkgErr;

  // 2. Product SKUs
  const skuRows = PRODUCTS.map((p) => ({
    id: p.id,
    org_id: orgId,
    product: p.product,
    product_id: p.productId,
    variant: p.variant,
    weight: p.weight,
    packaging_id: p.packagingId,
    hsn_code: p.hsnCode,
    gst_rate: p.gstRate,
    unit: p.unit,
  }));
  const { error: skuErr } = await supabase
    .from('product_skus')
    .upsert(skuRows, { onConflict: 'id', ignoreDuplicates: true });
  if (skuErr) throw skuErr;
}

/** Returns the authenticated user's id, or throws if no session exists. */
export async function initAuth(): Promise<string> {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session?.user) throw new Error('Not authenticated');
  return session.user.id;
}

/** Signs the current user out. */
export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}

// ─── Organisation ─────────────────────────────────────────────────────────────

/** Always returns the single fixed org id. */
export async function getOrCreateOrg(_userId: string): Promise<string> {
  return FIXED_ORG_ID;
}

// ─── Business Profile ─────────────────────────────────────────────────────────

export async function loadBusinessProfile(
  orgId: string,
): Promise<BusinessProfile | null> {
  const { data, error } = await supabase
    .from('business_profiles')
    .select('*')
    .eq('org_id', orgId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  return {
    name: data.name,
    address1: data.address1,
    address2: data.address2 ?? undefined,
    city: data.city,
    state: data.state,
    pinCode: data.pin_code,
    gstin: data.gstin,
    fssai: data.fssai,
    udyam: data.udyam ?? undefined,
    mobile: data.mobile,
    email: data.email ?? undefined,
    tagline: data.tagline ?? undefined,
    bankName: data.bank_name ?? undefined,
    accountNo: data.account_no ?? undefined,
    ifscCode: data.ifsc_code ?? undefined,
    upiId: data.upi_id ?? undefined,
    gstEnabled: data.gst_enabled,
  };
}

export async function saveBusinessProfile(
  orgId: string,
  profile: BusinessProfile,
): Promise<void> {
  const { error } = await supabase.from('business_profiles').upsert(
    {
      org_id: orgId,
      name: profile.name,
      address1: profile.address1,
      address2: profile.address2 ?? null,
      city: profile.city,
      state: profile.state,
      pin_code: profile.pinCode,
      gstin: profile.gstin,
      fssai: profile.fssai,
      udyam: profile.udyam || null,
      mobile: profile.mobile,
      email: profile.email ?? null,
      tagline: profile.tagline ?? null,
      bank_name: profile.bankName ?? null,
      account_no: profile.accountNo ?? null,
      ifsc_code: profile.ifscCode ?? null,
      upi_id: profile.upiId ?? null,
      gst_enabled: profile.gstEnabled,
    },
    { onConflict: 'org_id' },
  );
  if (error) throw error;
}

// ─── Customers ────────────────────────────────────────────────────────────────

function rowToCustomer(row: Record<string, unknown>): Customer {
  return {
    id: row.id as string,
    name: row.name as string,
    firmName: (row.firm_name as string | null) ?? undefined,
    mobile: row.mobile as string,
    alternateMobile: (row.alternate_mobile as string | null) ?? undefined,
    address1: row.address1 as string,
    address2: (row.address2 as string | null) ?? undefined,
    city: row.city as string,
    state: row.state as string,
    pinCode: (row.pin_code as string | null) ?? undefined,
    gstin: (row.gstin as string | null) ?? undefined,
    fssai: (row.fssai as string | null) ?? undefined,
    customerType: row.customer_type as Customer['customerType'],
    creditLimit: Number(row.credit_limit),
    paymentTerms: row.payment_terms as Customer['paymentTerms'],
    openingBalance: Number(row.opening_balance),
    notes: (row.notes as string | null) ?? undefined,
    createdOn: fromDbDate(row.created_on as string),
    active: row.active as boolean,
  };
}

export async function loadCustomers(
  orgId: string,
): Promise<{ customers: Customer[]; seq: number }> {
  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .eq('org_id', orgId)
    .order('seq', { ascending: true });
  if (error) throw error;

  const customers = (data ?? []).map(rowToCustomer);
  const seq =
    data && data.length > 0
      ? data.reduce((max, r) => Math.max(max, r.seq as number), 0)
      : 0;
  return { customers, seq };
}

export async function loadCustomersPaginated(
  orgId: string,
  page: number,
  pageSize: number,
  search: string,
  showInactive: boolean,
): Promise<{ customers: Customer[]; totalCount: number }> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from('customers')
    .select('*', { count: 'exact' })
    .eq('org_id', orgId)
    .order('seq', { ascending: true });

  if (!showInactive) {
    query = query.eq('active', true);
  }

  const s = search.trim();
  if (s) {
    query = query.or(
      `name.ilike.%${s}%,mobile.ilike.%${s}%,id.ilike.%${s}%,city.ilike.%${s}%,firm_name.ilike.%${s}%`,
    );
  }

  const { data, error, count } = await query.range(from, to);
  if (error) throw error;

  return { customers: (data ?? []).map(rowToCustomer), totalCount: count ?? 0 };
}

export async function saveCustomer(
  orgId: string,
  customer: Customer,
  seq: number,
): Promise<void> {
  const { error } = await supabase.from('customers').upsert({
    id: customer.id,
    org_id: orgId,
    seq,
    name: customer.name,
    firm_name: customer.firmName ?? null,
    mobile: customer.mobile,
    alternate_mobile: customer.alternateMobile ?? null,
    address1: customer.address1,
    address2: customer.address2 ?? null,
    city: customer.city,
    state: customer.state,
    pin_code: customer.pinCode ?? null,
    gstin: customer.gstin ?? null,
    fssai: customer.fssai ?? null,
    customer_type: customer.customerType,
    credit_limit: customer.creditLimit,
    payment_terms: customer.paymentTerms,
    opening_balance: customer.openingBalance,
    notes: customer.notes ?? null,
    active: customer.active,
    deleted_at: customer.active ? null : new Date().toISOString(),
    created_on: toDbDate(customer.createdOn),
  }, { onConflict: 'id,org_id' });
  if (error) throw error;
}

export async function updateCustomerInDb(
  orgId: string,
  customerId: string,
  data: Partial<Customer>,
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (data.name !== undefined) row.name = data.name;
  if (data.firmName !== undefined) row.firm_name = data.firmName ?? null;
  if (data.mobile !== undefined) row.mobile = data.mobile;
  if (data.alternateMobile !== undefined)
    row.alternate_mobile = data.alternateMobile ?? null;
  if (data.address1 !== undefined) row.address1 = data.address1;
  if (data.address2 !== undefined) row.address2 = data.address2 ?? null;
  if (data.city !== undefined) row.city = data.city;
  if (data.state !== undefined) row.state = data.state;
  if (data.pinCode !== undefined) row.pin_code = data.pinCode ?? null;
  if (data.gstin !== undefined) row.gstin = data.gstin ?? null;
  if (data.fssai !== undefined) row.fssai = data.fssai ?? null;
  if (data.customerType !== undefined) row.customer_type = data.customerType;
  if (data.creditLimit !== undefined) row.credit_limit = data.creditLimit;
  if (data.paymentTerms !== undefined) row.payment_terms = data.paymentTerms;
  if (data.openingBalance !== undefined)
    row.opening_balance = data.openingBalance;
  if (data.notes !== undefined) row.notes = data.notes ?? null;
  if (data.active !== undefined) {
    row.active = data.active;
    row.deleted_at = data.active ? null : new Date().toISOString();
  }

  const { error } = await supabase
    .from('customers')
    .update(row)
    .eq('id', customerId)
    .eq('org_id', orgId);
  if (error) throw error;
}

// ─── Invoices ─────────────────────────────────────────────────────────────────

function rowToInvoice(row: Record<string, unknown>): Invoice {
  const rawItems = (row.invoice_items as Record<string, unknown>[]) ?? [];
  const items: OrderItem[] = rawItems.map((item) => ({
    skuId: item.sku_id as string,
    product: item.product as string,
    variant: item.variant as string,
    weight: Number(item.weight),
    hsnCode: item.hsn_code as string,
    gstRate: Number(item.gst_rate),
    quantity: Number(item.quantity),
    rate: Number(item.rate),
    taxableValue: Number(item.taxable_value),
    cgst: Number(item.cgst),
    sgst: Number(item.sgst),
    igst: Number(item.igst),
    lineTotal: Number(item.line_total),
    unit: item.unit as string,
  }));

  return {
    id: row.id as string,
    invoiceNo: row.invoice_no as string,
    invoiceDate: fromDbDate(row.invoice_date as string),
    invoiceTime: fromDbTime(row.invoice_time as string),
    customerId: row.customer_id as string,
    customerSnapshot: row.customer_snapshot as Customer,
    items,
    subtotal: Number(row.subtotal),
    cgstTotal: Number(row.cgst_total),
    sgstTotal: Number(row.sgst_total),
    igstTotal: Number(row.igst_total),
    totalGST: Number(row.total_gst),
    discountType:     (row.discount_type as Invoice['discountType']) ?? undefined,
    discountValue:    row.discount_value  != null ? Number(row.discount_value)  : undefined,
    discountAmount:   row.discount_amount != null ? Number(row.discount_amount) : undefined,
    transportCharges: row.transport_charges != null && Number(row.transport_charges) > 0 ? Number(row.transport_charges) : undefined,
    loadingCharges:   row.loading_charges   != null && Number(row.loading_charges)   > 0 ? Number(row.loading_charges)   : undefined,
    roundOff: Number(row.round_off),
    grandTotal: Number(row.grand_total),
    isInterState: row.is_inter_state as boolean,
    paymentMode: row.payment_mode as Invoice['paymentMode'],
    amountInWords: row.amount_in_words as string,
    financialYear: row.financial_year as string,
    cancelled: row.cancelled as boolean,
  };
}

/**
 * ALL invoices for the org, newest first — paginated internally (see
 * fetchAllRows below) so the result is complete regardless of Supabase's
 * "Max Rows" setting, no matter how large the org's total invoice count
 * grows. This is what the store loads at boot into `invoices`, which
 * Dashboard/Reports/etc. all read from — an unbounded single request here
 * is exactly what silently dropped invoices older than a cutoff date in
 * production before (see fn history). `invoice_no` is a secondary sort key
 * so page boundaries stay deterministic when many invoices share a date.
 */
export async function loadInvoices(orgId: string): Promise<Invoice[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('invoices')
      .select('*, invoice_items(*)')
      .eq('org_id', orgId)
      .order('invoice_date', { ascending: false })
      .order('invoice_no', { ascending: false })
      .range(from, to),
  );
  return rows.map(rowToInvoice);
}

/**
 * Runs a query in fixed-size pages until a short page proves there's no more
 * data, so the caller gets the COMPLETE result set no matter what PostgREST's
 * "Max Rows" setting is (default 1000 — silently truncates any single
 * unbounded request, which is exactly what caused old invoices to vanish
 * from the deployed app). PAGE_SIZE is kept well under any sane Max Rows
 * value, so "fewer rows than asked for" reliably means "that was the last
 * page" — this makes ledger figures (opening balance especially) correct
 * forever, independent of that dashboard setting.
 */
async function fetchAllRows(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>,
  pageSize = 500,
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await buildQuery(offset, offset + pageSize - 1);
    if (error) throw error;
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < pageSize) return all;
    offset += pageSize;
  }
}

/**
 * ALL invoices for a single customer, newest first — scoped by
 * (org_id, customer_id) instead of pulling the whole org's history, and
 * paginated internally (see fetchAllRows) so it's never subject to Max Rows
 * truncation either, however large one customer's history gets. Line items
 * aren't needed for a ledger row, so they're skipped (rowToInvoice defaults
 * `items` to `[]` when `invoice_items` isn't in the selected row).
 * Powers the bank-statement-style CustomerLedgerV2 view.
 */
export async function loadInvoicesForCustomer(orgId: string, customerId: string): Promise<Invoice[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('invoices')
      .select('*')
      .eq('org_id', orgId)
      .eq('customer_id', customerId)
      .order('invoice_date', { ascending: false })
      .order('invoice_time', { ascending: false })
      .range(from, to),
  );
  return rows.map(rowToInvoice);
}

/**
 * Invoices from a given date onward, org-wide, newest first — no line items
 * (Dashboard's Today/7-day/30-day figures only need totals per invoice, not
 * items). Bounded by the date filter itself, so no pagination loop is
 * needed: at current volumes a 30-day window is a couple hundred rows at
 * most, nowhere near Max Rows. Powers Dashboard's rolling KPIs and chart.
 */
export async function loadInvoicesSince(orgId: string, sinceDateDdMmYyyy: string): Promise<Invoice[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('*')
    .eq('org_id', orgId)
    .gte('invoice_date', toDbDate(sinceDateDdMmYyyy))
    .order('invoice_date', { ascending: false })
    .order('invoice_no', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToInvoice);
}

/** The most recent N invoices org-wide, newest first — no line items. Its
 * own tiny query (rather than derived from loadInvoicesSince's window) so
 * "Recent Invoices" is always exactly the last N regardless of how quiet
 * the most recent stretch has been. Powers Dashboard's Recent Invoices list.
 */
export async function loadRecentInvoices(orgId: string, limit: number): Promise<Invoice[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('*')
    .eq('org_id', orgId)
    .eq('cancelled', false)
    .order('invoice_date', { ascending: false })
    .order('invoice_no', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map(rowToInvoice);
}

/**
 * Full invoices (with line items) for exactly one date — Dashboard's
 * Today's-Sales-by-SKU breakdown is the only widget that needs items, and
 * only for today, so this is the one query that pays the invoice_items join.
 */
export async function loadInvoicesForDate(orgId: string, dateDdMmYyyy: string): Promise<Invoice[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('*, invoice_items(*)')
    .eq('org_id', orgId)
    .eq('invoice_date', toDbDate(dateDdMmYyyy));
  if (error) throw error;
  return (data ?? []).map(rowToInvoice);
}

/**
 * Server-side per-customer outstanding balance (opening_balance + invoiced
 * − paid), via the fn_customer_outstanding SQL aggregate — one indexed
 * GROUP BY pass in Postgres instead of Dashboard's Top Debtors card
 * scanning every invoice × every payment receipt in the browser. See
 * supabase/migrations/20260913000000_customer_outstanding_aggregate.sql.
 */
export async function getCustomerOutstanding(orgId: string): Promise<Record<string, number>> {
  const { data, error } = await supabase.rpc('fn_customer_outstanding', { p_org_id: orgId });
  if (error) throw error;
  const result: Record<string, number> = {};
  for (const row of (data ?? []) as { customer_id: string; outstanding: number }[]) {
    result[row.customer_id] = Number(row.outstanding);
  }
  return result;
}

/**
 * Same as getCustomerOutstanding, but as of an arbitrary cutoff date instead
 * of "now" — via fn_customer_outstanding_asof. Powers the Quarterly report's
 * "Outstanding Receivables as of <quarter end>" figure, which needs a
 * cumulative balance from before the quarter too, not just activity within it.
 */
export async function getCustomerOutstandingAsOf(orgId: string, asOfDateDdMmYyyy: string): Promise<Record<string, number>> {
  const { data, error } = await supabase.rpc('fn_customer_outstanding_asof', {
    p_org_id: orgId,
    p_asof: toDbDate(asOfDateDdMmYyyy),
  });
  if (error) throw error;
  const result: Record<string, number> = {};
  for (const row of (data ?? []) as { customer_id: string; outstanding: number }[]) {
    result[row.customer_id] = Number(row.outstanding);
  }
  return result;
}

/**
 * Per-customer last invoice date and last payment date, via
 * fn_customer_last_activity — one indexed pass instead of scanning every
 * invoice and every payment receipt ever created just to find two MAX()
 * dates per customer. Powers the Customer Inactivity report.
 */
export async function getCustomerLastActivity(
  orgId: string,
): Promise<Record<string, { lastInvoiceDate: string | null; lastPaymentDate: string | null }>> {
  const { data, error } = await supabase.rpc('fn_customer_last_activity', { p_org_id: orgId });
  if (error) throw error;
  const result: Record<string, { lastInvoiceDate: string | null; lastPaymentDate: string | null }> = {};
  for (const row of (data ?? []) as { customer_id: string; last_invoice_date: string | null; last_payment_date: string | null }[]) {
    result[row.customer_id] = {
      lastInvoiceDate: row.last_invoice_date ? fromDbDate(row.last_invoice_date) : null,
      lastPaymentDate: row.last_payment_date ? fromDbDate(row.last_payment_date) : null,
    };
  }
  return result;
}

/**
 * Invoices within a date range (inclusive), org-wide, WITH line items —
 * every Reports tab operates on a bounded window (a month, a quarter, the
 * current fiscal year) so this is the one query that serves all of them,
 * instead of each tab filtering the org's entire history in the browser.
 * No pagination loop needed: every caller's window is at most ~1 fiscal
 * year, nowhere near Max Rows at current volumes.
 */
export async function loadInvoicesInRange(orgId: string, fromDateDdMmYyyy: string, toDateDdMmYyyy: string): Promise<Invoice[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('*, invoice_items(*)')
    .eq('org_id', orgId)
    .gte('invoice_date', toDbDate(fromDateDdMmYyyy))
    .lte('invoice_date', toDbDate(toDateDdMmYyyy))
    .order('invoice_date', { ascending: false })
    .order('invoice_no', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToInvoice);
}

/** Just the invoice numbers for the org — enough to derive the FY/month
 * sequence counters at boot without pulling full rows (or their line
 * items). Paginated internally since it's still an org-wide, unbounded-by-
 * date query. */
export async function loadInvoiceNumbers(orgId: string): Promise<string[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('invoices')
      .select('invoice_no')
      .eq('org_id', orgId)
      .range(from, to),
  );
  return rows.map(r => r.invoice_no as string);
}

/** A single invoice by id, with line items — for InvoiceView, instead of
 * relying on the whole org's history already being loaded into the store. */
export async function getInvoiceById(orgId: string, id: string): Promise<Invoice | null> {
  const { data, error } = await supabase
    .from('invoices')
    .select('*, invoice_items(*)')
    .eq('org_id', orgId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToInvoice(data) : null;
}

/** Count of non-cancelled invoices on a given date — for the Sidebar's
 * today's-sales badge, without loading any invoice rows at all. */
export async function countInvoicesForDate(orgId: string, dateDdMmYyyy: string): Promise<number> {
  const { count, error } = await supabase
    .from('invoices')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('invoice_date', toDbDate(dateDdMmYyyy))
    .eq('cancelled', false);
  if (error) throw error;
  return count ?? 0;
}

/**
 * All-time revenue total (sum of grand_total, non-cancelled) — for
 * InvoiceHistory's password-gated header figure. PostgREST aggregate
 * functions are disabled on this project, so this fetches just the
 * grand_total column (paginated via fetchAllRows, safe regardless of Max
 * Rows) and sums client-side — a skinny single-column fetch, not full rows.
 */
export async function getInvoiceTotalRevenue(orgId: string): Promise<number> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('invoices')
      .select('grand_total')
      .eq('org_id', orgId)
      .eq('cancelled', false)
      .range(from, to),
  );
  return rows.reduce((s, r) => s + Number(r.grand_total), 0);
}

/**
 * Server-side paginated invoice history: pushes search, the payment-mode
 * and cancelled filters, and LIMIT/OFFSET to Postgres instead of pulling
 * every invoice down to filter client-side. Mirrors loadCustomersPaginated.
 */
export async function loadInvoicesPage(
  orgId: string,
  page: number,
  pageSize: number,
  search: string,
  paymentFilter: 'All' | 'Cash' | 'Credit',
  showCancelled: boolean,
): Promise<{ invoices: Invoice[]; totalCount: number }> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from('invoices')
    .select('*, invoice_items(*)', { count: 'exact' })
    .eq('org_id', orgId)
    .eq('cancelled', showCancelled)
    .order('invoice_date', { ascending: false })
    .order('invoice_no', { ascending: false });

  if (paymentFilter !== 'All') {
    query = query.eq('payment_mode', paymentFilter);
  }

  const s = search.trim();
  if (s) {
    const orParts = [
      `invoice_no.ilike.%${s}%`,
      `customer_snapshot->>name.ilike.%${s}%`,
      `customer_snapshot->>mobile.ilike.%${s}%`,
    ];
    // A fully-typed DD/MM/YYYY also matches the invoice date exactly
    // (partial-date substring search isn't supported server-side).
    const isoDate = ddmmyyyyToIso(s);
    if (isoDate) orParts.push(`invoice_date.eq.${isoDate}`);
    query = query.or(orParts.join(','));
  }

  const { data, error, count } = await query.range(from, to);
  if (error) throw error;

  return { invoices: (data ?? []).map(rowToInvoice), totalCount: count ?? 0 };
}

export async function saveInvoice(
  orgId: string,
  invoice: Invoice,
  items: OrderItem[],
  readyStockTxns: ReadyStockTransaction[],
  newReadyStock: Record<string, number>,
): Promise<void> {
  const { error: invErr } = await supabase.from('invoices').insert({
    id: invoice.id,
    org_id: orgId,
    invoice_no: invoice.invoiceNo,
    invoice_date: toDbDate(invoice.invoiceDate),
    invoice_time: `${invoice.invoiceTime}:00`,
    customer_id: invoice.customerId,
    customer_snapshot: invoice.customerSnapshot,
    subtotal: invoice.subtotal,
    cgst_total: invoice.cgstTotal,
    sgst_total: invoice.sgstTotal,
    igst_total: invoice.igstTotal,
    total_gst: invoice.totalGST,
    discount_type:    invoice.discountType    ?? null,
    discount_value:   invoice.discountValue   ?? null,
    discount_amount:  invoice.discountAmount  ?? null,
    transport_charges: invoice.transportCharges ?? null,
    loading_charges:   invoice.loadingCharges   ?? null,
    round_off: invoice.roundOff,
    grand_total: invoice.grandTotal,
    is_inter_state: invoice.isInterState,
    payment_mode: invoice.paymentMode,
    amount_in_words: invoice.amountInWords,
    financial_year: invoice.financialYear,
    cancelled: false,
  });
  if (invErr) throw invErr;

  // If any step below fails, delete the invoice header so the invoice number can
  // be reused on retry instead of hitting a unique-constraint collision.
  try {
    const itemRows = items.map((item) => ({
      invoice_id: invoice.id,
      sku_id: item.skuId,
      product: item.product,
      variant: item.variant,
      weight: item.weight,
      hsn_code: item.hsnCode,
      gst_rate: item.gstRate,
      quantity: item.quantity,
      rate: item.rate,
      taxable_value: item.taxableValue,
      cgst: item.cgst,
      sgst: item.sgst,
      igst: item.igst,
      line_total: item.lineTotal,
      unit: item.unit,
    }));
    const { error: itemsErr } = await supabase
      .from('invoice_items')
      .insert(itemRows);
    if (itemsErr) throw itemsErr;

    // Record ready stock deductions
    if (readyStockTxns.length > 0) {
      const txnRows = readyStockTxns.map((t) => ({
        id: t.id,
        org_id: orgId,
        date: toDbDate(t.date),
        time: `${t.time}:00`,
        sku_id: t.skuId,
        sku_name: t.skuName,
        type: t.type,
        quantity: t.quantity,
        previous_stock: t.previousStock,
        new_stock: t.newStock,
        reason: t.reason,
      }));
      const { error: txnErr } = await supabase
        .from('ready_stock_transactions')
        .insert(txnRows);
      if (txnErr) throw txnErr;
    }

    // Update ready_stock balance snapshots
    const readyStockUpserts = Object.entries(newReadyStock).map(
      ([skuId, quantity]) => ({ org_id: orgId, sku_id: skuId, quantity }),
    );
    if (readyStockUpserts.length > 0) {
      const { error: stockErr } = await supabase
        .from('ready_stock')
        .upsert(readyStockUpserts, { onConflict: 'org_id,sku_id' });
      if (stockErr) throw stockErr;
    }
  } catch (err) {
    // Remove the orphan invoice header so the invoice number is free to reuse.
    await supabase.from('invoices').delete().eq('id', invoice.id).eq('org_id', orgId);
    throw err;
  }
}

export async function cancelInvoiceInDb(
  orgId: string,
  invoiceId: string,
  restorationTxns: ReadyStockTransaction[],
  newReadyStock: Record<string, number>,
): Promise<void> {
  const { error } = await supabase
    .from('invoices')
    .update({ cancelled: true, cancelled_at: new Date().toISOString() })
    .eq('id', invoiceId)
    .eq('org_id', orgId);
  if (error) throw error;

  if (restorationTxns.length > 0) {
    const txnRows = restorationTxns.map((t) => ({
      id: t.id,
      org_id: orgId,
      date: toDbDate(t.date),
      time: `${t.time}:00`,
      sku_id: t.skuId,
      sku_name: t.skuName,
      type: t.type,
      quantity: t.quantity,
      previous_stock: t.previousStock,
      new_stock: t.newStock,
      reason: t.reason ?? null,
    }));
    const { error: txnErr } = await supabase
      .from('ready_stock_transactions')
      .insert(txnRows);
    if (txnErr) throw txnErr;

    const readyStockUpserts = Object.entries(newReadyStock).map(
      ([skuId, quantity]) => ({ org_id: orgId, sku_id: skuId, quantity }),
    );
    const { error: stockErr } = await supabase
      .from('ready_stock')
      .upsert(readyStockUpserts, { onConflict: 'org_id,sku_id' });
    if (stockErr) throw stockErr;
  }
}

export async function updateInvoicePaymentModeInDb(
  orgId: string,
  invoiceId: string,
  paymentMode: 'Cash' | 'Credit',
): Promise<void> {
  const { error } = await supabase
    .from('invoices')
    .update({ payment_mode: paymentMode })
    .eq('id', invoiceId)
    .eq('org_id', orgId);
  if (error) throw error;
}

// ─── Proforma Invoices ─────────────────────────────────────────────────────
// Stored in their own table (items embedded as jsonb) so they never surface
// in GST reports, the customer ledger, or stock deductions — see migration
// 20260726000000_create_proforma_invoices.sql.

function rowToProforma(row: Record<string, unknown>): Invoice {
  return {
    id: row.id as string,
    invoiceNo: row.proforma_no as string,
    invoiceDate: fromDbDate(row.invoice_date as string),
    invoiceTime: fromDbTime(row.invoice_time as string),
    customerId: row.customer_id as string,
    customerSnapshot: row.customer_snapshot as Customer,
    items: (row.items as OrderItem[]) ?? [],
    subtotal: Number(row.subtotal),
    cgstTotal: Number(row.cgst_total),
    sgstTotal: Number(row.sgst_total),
    igstTotal: Number(row.igst_total),
    totalGST: Number(row.total_gst),
    discountType:     (row.discount_type as Invoice['discountType']) ?? undefined,
    discountValue:    row.discount_value  != null ? Number(row.discount_value)  : undefined,
    discountAmount:   row.discount_amount != null ? Number(row.discount_amount) : undefined,
    transportCharges: row.transport_charges != null && Number(row.transport_charges) > 0 ? Number(row.transport_charges) : undefined,
    loadingCharges:   row.loading_charges   != null && Number(row.loading_charges)   > 0 ? Number(row.loading_charges)   : undefined,
    roundOff: Number(row.round_off),
    grandTotal: Number(row.grand_total),
    isInterState: row.is_inter_state as boolean,
    paymentMode: row.payment_mode as Invoice['paymentMode'],
    amountInWords: row.amount_in_words as string,
    financialYear: row.financial_year as string,
    cancelled: false,
    docType: 'proforma',
  };
}

export async function loadProformaInvoices(orgId: string): Promise<Invoice[]> {
  const { data, error } = await supabase
    .from('proforma_invoices')
    .select('*')
    .eq('org_id', orgId)
    .order('invoice_date', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToProforma);
}

/** Server-side paginated proforma history — see loadInvoicesPage. */
export async function loadProformaInvoicesPage(
  orgId: string,
  page: number,
  pageSize: number,
  search: string,
  paymentFilter: 'All' | 'Cash' | 'Credit',
): Promise<{ invoices: Invoice[]; totalCount: number }> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from('proforma_invoices')
    .select('*', { count: 'exact' })
    .eq('org_id', orgId)
    .order('invoice_date', { ascending: false })
    .order('proforma_no', { ascending: false });

  if (paymentFilter !== 'All') {
    query = query.eq('payment_mode', paymentFilter);
  }

  const s = search.trim();
  if (s) {
    const orParts = [
      `proforma_no.ilike.%${s}%`,
      `customer_snapshot->>name.ilike.%${s}%`,
      `customer_snapshot->>mobile.ilike.%${s}%`,
    ];
    const isoDate = ddmmyyyyToIso(s);
    if (isoDate) orParts.push(`invoice_date.eq.${isoDate}`);
    query = query.or(orParts.join(','));
  }

  const { data, error, count } = await query.range(from, to);
  if (error) throw error;

  return { invoices: (data ?? []).map(rowToProforma), totalCount: count ?? 0 };
}

export async function saveProformaInvoice(orgId: string, invoice: Invoice): Promise<void> {
  const { error } = await supabase.from('proforma_invoices').insert({
    id: invoice.id,
    org_id: orgId,
    proforma_no: invoice.invoiceNo,
    invoice_date: toDbDate(invoice.invoiceDate),
    invoice_time: `${invoice.invoiceTime}:00`,
    customer_id: invoice.customerId,
    customer_snapshot: invoice.customerSnapshot,
    items: invoice.items,
    subtotal: invoice.subtotal,
    cgst_total: invoice.cgstTotal,
    sgst_total: invoice.sgstTotal,
    igst_total: invoice.igstTotal,
    total_gst: invoice.totalGST,
    discount_type:    invoice.discountType    ?? null,
    discount_value:   invoice.discountValue   ?? null,
    discount_amount:  invoice.discountAmount  ?? null,
    transport_charges: invoice.transportCharges ?? null,
    loading_charges:   invoice.loadingCharges   ?? null,
    round_off: invoice.roundOff,
    grand_total: invoice.grandTotal,
    is_inter_state: invoice.isInterState,
    payment_mode: invoice.paymentMode,
    amount_in_words: invoice.amountInWords,
    financial_year: invoice.financialYear,
  });
  if (error) throw error;
}

// ─── Payment Receipts ─────────────────────────────────────────────────────────

function rowToReceipt(row: Record<string, unknown>): PaymentReceipt {
  return {
    id: row.id as string,
    customerId: row.customer_id as string,
    date: fromDbDate(row.date as string),
    time: fromDbTime(row.time as string),
    amount: Number(row.amount),
    mode: row.mode as PaymentReceipt['mode'],
    referenceNo: (row.reference_no as string | null) ?? undefined,
    notes: (row.notes as string | null) ?? undefined,
  };
}

/**
 * ALL payment receipts for the org, newest first — paginated internally
 * (see fetchAllRows) so it's complete regardless of Max Rows. This is what
 * the store loads at boot into `paymentReceipts`, which Dashboard/Reports/
 * the classic ledger all read from. `id` is a secondary sort key so page
 * boundaries stay deterministic when several receipts share a date.
 */
export async function loadPaymentReceipts(
  orgId: string,
): Promise<{ receipts: PaymentReceipt[]; seq: number }> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('payment_receipts')
      .select('*')
      .eq('org_id', orgId)
      .order('date', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to),
  );

  const receipts = rows.map(rowToReceipt);
  const seq =
    rows.length > 0
      ? rows.reduce(
          (max, r) => Math.max(max, parseInt((r.id as string).replace('REC-', ''), 10) || 0),
          0,
        )
      : 0;
  return { receipts, seq };
}

/**
 * ALL payment receipts for a single customer, newest first — scoped by
 * (org_id, customer_id) and paginated internally (see fetchAllRows) so it's
 * complete and correct regardless of Max Rows, unlike the org-wide
 * `paymentReceipts` array in the store (loaded via loadPaymentReceipts
 * above, which IS still subject to Max Rows truncation once the org's total
 * payment count grows past it). Powers CustomerLedgerV2's opening balance.
 */
export async function loadPaymentReceiptsForCustomer(orgId: string, customerId: string): Promise<PaymentReceipt[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('payment_receipts')
      .select('*')
      .eq('org_id', orgId)
      .eq('customer_id', customerId)
      .order('date', { ascending: false })
      .order('time', { ascending: false })
      .range(from, to),
  );
  return rows.map(rowToReceipt);
}

/**
 * Payment receipts within a date range (inclusive), org-wide — the
 * Reports-tab counterpart to loadInvoicesInRange. No pagination loop
 * needed: every caller's window is at most ~1 fiscal year.
 */
export async function loadPaymentReceiptsInRange(orgId: string, fromDateDdMmYyyy: string, toDateDdMmYyyy: string): Promise<PaymentReceipt[]> {
  const { data, error } = await supabase
    .from('payment_receipts')
    .select('*')
    .eq('org_id', orgId)
    .gte('date', toDbDate(fromDateDdMmYyyy))
    .lte('date', toDbDate(toDateDdMmYyyy))
    .order('date', { ascending: false })
    .order('time', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToReceipt);
}

/** Just the receipt ids for the org — enough to derive the REC-#### sequence
 * counter at boot without pulling full rows. Paginated internally. */
export async function loadPaymentReceiptIds(orgId: string): Promise<string[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('payment_receipts')
      .select('id')
      .eq('org_id', orgId)
      .range(from, to),
  );
  return rows.map(r => r.id as string);
}

export async function savePaymentReceipt(
  orgId: string,
  receipt: PaymentReceipt,
): Promise<void> {
  const { error } = await supabase.from('payment_receipts').insert({
    id: receipt.id,
    org_id: orgId,
    customer_id: receipt.customerId,
    date: toDbDate(receipt.date),
    time: `${receipt.time}:00`,
    amount: receipt.amount,
    mode: receipt.mode,
    reference_no: receipt.referenceNo ?? null,
    notes: receipt.notes ?? null,
  });
  if (error) throw error;
}

export async function updatePaymentReceiptInDb(
  orgId: string,
  receiptId: string,
  data: Pick<PaymentReceipt, 'date' | 'amount' | 'mode' | 'referenceNo' | 'notes'>,
): Promise<void> {
  const { error } = await supabase
    .from('payment_receipts')
    .update({
      date: toDbDate(data.date),
      amount: data.amount,
      mode: data.mode,
      reference_no: data.referenceNo ?? null,
      notes: data.notes ?? null,
    })
    .eq('id', receiptId)
    .eq('org_id', orgId);
  if (error) throw error;
}

// ─── Packaging Entries ────────────────────────────────────────────────────────

function rowToPackagingEntry(row: Record<string, unknown>): PackagingEntry {
  return {
    id: row.id as string,
    date: fromDbDate(row.date as string),
    time: fromDbTime(row.time as string),
    materialId: row.material_id as string,
    materialName: row.material_name as string,
    entryType: row.entry_type as PackagingEntry['entryType'],
    quantity: Number(row.quantity),
    priceUnit: (row.price_unit as PackagingEntry['priceUnit'] | null) ?? undefined,
    pricePerUnit:
      row.price_per_unit != null ? Number(row.price_per_unit) : undefined,
    totalAmount: row.total_amount != null ? Number(row.total_amount) : undefined,
    supplier: (row.supplier as string | null) ?? undefined,
    notes: (row.notes as string | null) ?? undefined,
  };
}

export async function loadPackagingEntries(
  orgId: string,
): Promise<PackagingEntry[]> {
  const { data, error } = await supabase
    .from('packaging_entries')
    .select('*')
    .eq('org_id', orgId)
    .order('date', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToPackagingEntry);
}

export async function savePackagingEntry(
  orgId: string,
  entry: PackagingEntry,
  newStock: number,
): Promise<void> {
  const { error: entryErr } = await supabase.from('packaging_entries').insert({
    id: entry.id,
    org_id: orgId,
    date: toDbDate(entry.date),
    time: `${entry.time}:00`,
    material_id: entry.materialId,
    material_name: entry.materialName,
    entry_type: entry.entryType,
    quantity: entry.quantity,
    price_unit: entry.priceUnit ?? null,
    price_per_unit: entry.pricePerUnit ?? null,
    total_amount: entry.totalAmount ?? null,
    supplier: entry.supplier ?? null,
    notes: entry.notes ?? null,
  });
  if (entryErr) throw entryErr;

  const { error: stockErr } = await supabase
    .from('packaging_stock')
    .upsert(
      { org_id: orgId, material_id: entry.materialId, quantity: newStock },
      { onConflict: 'org_id,material_id' },
    );
  if (stockErr) throw stockErr;
}

export async function saveRecalculatedPackagingStock(
  orgId: string,
  balances: { materialId: string; quantity: number }[],
): Promise<void> {
  const { error } = await supabase
    .from('packaging_stock')
    .upsert(
      balances.map(b => ({ org_id: orgId, material_id: b.materialId, quantity: b.quantity })),
      { onConflict: 'org_id,material_id' },
    );
  if (error) throw error;
}

export async function clearAllPackagingData(orgId: string): Promise<void> {
  const { error: entryErr } = await supabase
    .from('packaging_entries')
    .delete()
    .eq('org_id', orgId);
  if (entryErr) throw entryErr;

  const { error: stockErr } = await supabase
    .from('packaging_stock')
    .delete()
    .eq('org_id', orgId);
  if (stockErr) throw stockErr;
}

// ─── Production Logs ──────────────────────────────────────────────────────────

function rowToProductionLog(row: Record<string, unknown>): ProductionLog {
  return {
    id: row.id as string,
    date: fromDbDate(row.date as string),
    time: fromDbTime(row.time as string),
    productName: row.product_name as string,
    quantityProduced: Number(row.quantity_produced),
    notes: (row.notes as string | null) ?? undefined,
  };
}

export async function loadProductionLogs(
  orgId: string,
): Promise<ProductionLog[]> {
  const { data, error } = await supabase
    .from('production_logs')
    .select('*')
    .eq('org_id', orgId)
    .order('date', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToProductionLog);
}

export async function saveProductionLog(
  orgId: string,
  log: ProductionLog,
): Promise<void> {
  const { error } = await supabase.from('production_logs').insert({
    id: log.id,
    org_id: orgId,
    date: toDbDate(log.date),
    time: `${log.time}:00`,
    product_name: log.productName,
    quantity_produced: log.quantityProduced,
    notes: log.notes ?? null,
  });
  if (error) throw error;
}

// ─── Stock Data ───────────────────────────────────────────────────────────────

function rowToStockTx(row: Record<string, unknown>): StockTransaction {
  return {
    id: row.id as string,
    type: row.type as StockTransaction['type'],
    itemType: row.item_type as StockTransaction['itemType'],
    itemId: row.item_id as string,
    itemName: row.item_name as string,
    quantity: Number(row.quantity),
    previousStock: Number(row.previous_stock),
    newStock: Number(row.new_stock),
    reason: row.reason as string,
    supplierName: (row.supplier_name as string | null) ?? undefined,
    invoiceNo: (row.invoice_no as string | null) ?? undefined,
    date: fromDbDate(row.date as string),
    time: fromDbTime(row.time as string),
  };
}

function rowToReadyStockTx(row: Record<string, unknown>): ReadyStockTransaction {
  return {
    id: row.id as string,
    date: fromDbDate(row.date as string),
    time: fromDbTime(row.time as string),
    skuId: row.sku_id as string,
    skuName: row.sku_name as string,
    type: row.type as ReadyStockTransaction['type'],
    quantity: Number(row.quantity),
    previousStock: Number(row.previous_stock),
    newStock: Number(row.new_stock),
    reason: row.reason as string,
  };
}

export async function loadStockData(orgId: string): Promise<{
  rawMaterialStock: Record<string, number>;
  packagingStock: Record<string, number>;
  readyStock: Record<string, number>;
  stockTransactions: StockTransaction[];
  readyStockTransactions: ReadyStockTransaction[];
}> {
  const [rawRes, pkgRes, readyRes, stockTxRes, readyTxRes] = await Promise.all([
    supabase.from('raw_material_stock').select('*').eq('org_id', orgId),
    supabase.from('packaging_stock').select('*').eq('org_id', orgId),
    supabase.from('ready_stock').select('*').eq('org_id', orgId),
    supabase
      .from('stock_transactions')
      .select('*')
      .eq('org_id', orgId)
      .order('date', { ascending: false }),
    supabase
      .from('ready_stock_transactions')
      .select('*')
      .eq('org_id', orgId)
      .order('date', { ascending: false }),
  ]);

  const rawMaterialStock: Record<string, number> = {};
  for (const r of rawRes.data ?? []) {
    rawMaterialStock[r.material_id as string] = Number(r.quantity);
  }

  const packagingStock: Record<string, number> = {};
  for (const r of pkgRes.data ?? []) {
    packagingStock[r.material_id as string] = Number(r.quantity);
  }

  const readyStock: Record<string, number> = {};
  for (const r of readyRes.data ?? []) {
    readyStock[r.sku_id as string] = Number(r.quantity);
  }

  const stockTransactions = (stockTxRes.data ?? []).map(rowToStockTx);
  const readyStockTransactions = (readyTxRes.data ?? []).map(rowToReadyStockTx);

  return {
    rawMaterialStock,
    packagingStock,
    readyStock,
    stockTransactions,
    readyStockTransactions,
  };
}

export async function saveStockTransaction(
  orgId: string,
  txn: StockTransaction,
  newStockQty: number,
): Promise<void> {
  const { error: txErr } = await supabase.from('stock_transactions').insert({
    id: txn.id,
    org_id: orgId,
    type: txn.type,
    item_type: txn.itemType,
    item_id: txn.itemId,
    item_name: txn.itemName,
    quantity: txn.quantity,
    previous_stock: txn.previousStock,
    new_stock: txn.newStock,
    reason: txn.reason,
    supplier_name: txn.supplierName ?? null,
    invoice_no: txn.invoiceNo ?? null,
    date: toDbDate(txn.date),
    time: `${txn.time}:00`,
  });
  if (txErr) throw txErr;

  const stockTable =
    txn.itemType === 'raw' ? 'raw_material_stock' : 'packaging_stock';
  const idCol = txn.itemType === 'raw' ? 'material_id' : 'material_id';
  const { error: stockErr } = await supabase
    .from(stockTable)
    .upsert(
      { org_id: orgId, [idCol]: txn.itemId, quantity: newStockQty },
      { onConflict: `org_id,${idCol}` },
    );
  if (stockErr) throw stockErr;
}

export async function saveReadyStockTransaction(
  orgId: string,
  txn: ReadyStockTransaction,
): Promise<void> {
  const { error: txErr } = await supabase
    .from('ready_stock_transactions')
    .insert({
      id: txn.id,
      org_id: orgId,
      date: toDbDate(txn.date),
      time: `${txn.time}:00`,
      sku_id: txn.skuId,
      sku_name: txn.skuName,
      type: txn.type,
      quantity: txn.quantity,
      previous_stock: txn.previousStock,
      new_stock: txn.newStock,
      reason: txn.reason ?? null,
    });
  if (txErr) throw txErr;

  const { error: stockErr } = await supabase
    .from('ready_stock')
    .upsert(
      { org_id: orgId, sku_id: txn.skuId, quantity: txn.newStock },
      { onConflict: 'org_id,sku_id' },
    );
  if (stockErr) throw stockErr;
}

export async function updateReadyStockTransactionInDb(
  orgId: string,
  txn: ReadyStockTransaction,
): Promise<void> {
  const { error: txErr } = await supabase
    .from('ready_stock_transactions')
    .update({
      quantity: txn.quantity,
      new_stock: txn.newStock,
      reason: txn.reason ?? null,
    })
    .eq('id', txn.id)
    .eq('org_id', orgId);
  if (txErr) throw txErr;

  const { error: stockErr } = await supabase
    .from('ready_stock')
    .upsert(
      { org_id: orgId, sku_id: txn.skuId, quantity: txn.newStock },
      { onConflict: 'org_id,sku_id' },
    );
  if (stockErr) throw stockErr;
}

export async function deleteReadyStockTransactionInDb(
  orgId: string,
  txnId: string,
  skuId: string,
  newCurrentStock: number,
): Promise<void> {
  const { error: txErr } = await supabase
    .from('ready_stock_transactions')
    .delete()
    .eq('id', txnId)
    .eq('org_id', orgId);
  if (txErr) throw txErr;

  const { error: stockErr } = await supabase
    .from('ready_stock')
    .upsert(
      { org_id: orgId, sku_id: skuId, quantity: newCurrentStock },
      { onConflict: 'org_id,sku_id' },
    );
  if (stockErr) throw stockErr;
}

// ─── Price List ───────────────────────────────────────────────────────────────

export async function loadPriceList(
  orgId: string,
): Promise<Record<string, number>> {
  const { data, error } = await supabase
    .from('price_list')
    .select('*')
    .eq('org_id', orgId);
  if (error) throw error;
  const result: Record<string, number> = {};
  for (const r of data ?? []) result[r.sku_id as string] = Number(r.rate);
  return result;
}

export async function savePrice(
  orgId: string,
  skuId: string,
  rate: number,
): Promise<void> {
  const { error } = await supabase
    .from('price_list')
    .upsert(
      { org_id: orgId, sku_id: skuId, rate },
      { onConflict: 'org_id,sku_id' },
    );
  if (error) throw error;
}

// ─── Reorder Levels ───────────────────────────────────────────────────────────

export async function loadReorderLevels(orgId: string): Promise<{
  raw: Record<string, number>;
  packaging: Record<string, number>;
  ready: Record<string, number>;
}> {
  const { data, error } = await supabase
    .from('reorder_levels')
    .select('*')
    .eq('org_id', orgId);
  if (error) throw error;

  const result = {
    raw: {} as Record<string, number>,
    packaging: {} as Record<string, number>,
    ready: {} as Record<string, number>,
  };
  for (const r of data ?? []) {
    const cat = r.category as 'raw' | 'packaging' | 'ready';
    result[cat][r.item_id as string] = Number(r.level);
  }
  return result;
}

export async function saveReorderLevel(
  orgId: string,
  category: 'raw' | 'packaging' | 'ready',
  itemId: string,
  level: number,
): Promise<void> {
  const { error } = await supabase
    .from('reorder_levels')
    .upsert(
      { org_id: orgId, category, item_id: itemId, level },
      { onConflict: 'org_id,category,item_id' },
    );
  if (error) throw error;
}

// ─── Purchase Bills ───────────────────────────────────────────────────────────

function rowToPurchaseBill(r: Record<string, unknown>): PurchaseBill {
  return {
    id: r.id as string,
    supplierName: r.supplier_name as string,
    supplierGstin: (r.supplier_gstin as string | null) ?? undefined,
    supplierState: r.supplier_state as string,
    billNo: r.bill_no as string,
    billDate: fromDbDate(r.bill_date as string),
    isInterState: !!r.is_inter_state,
    items: (r.items as PurchaseItem[]) ?? [],
    taxableTotal: Number(r.taxable_total),
    cgstTotal: Number(r.cgst_total),
    sgstTotal: Number(r.sgst_total),
    igstTotal: Number(r.igst_total),
    otherCharges: Number(r.other_charges),
    roundOff: Number(r.round_off),
    totalAmount: Number(r.total_amount),
    itcEligible: r.itc_eligible !== false,
    notes: (r.notes as string | null) ?? undefined,
  };
}

export async function loadPurchaseBillsInRange(orgId: string, fromDdMmYyyy: string, toDdMmYyyy: string): Promise<PurchaseBill[]> {
  const { data, error } = await supabase
    .from('purchase_bills')
    .select('*')
    .eq('org_id', orgId)
    .gte('bill_date', toDbDate(fromDdMmYyyy))
    .lte('bill_date', toDbDate(toDdMmYyyy))
    .order('bill_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToPurchaseBill);
}

export async function savePurchaseBill(orgId: string, bill: PurchaseBill): Promise<void> {
  const { error } = await supabase.from('purchase_bills').upsert({
    id: bill.id,
    org_id: orgId,
    supplier_name: bill.supplierName,
    supplier_gstin: bill.supplierGstin || null,
    supplier_state: bill.supplierState,
    bill_no: bill.billNo,
    bill_date: toDbDate(bill.billDate),
    is_inter_state: bill.isInterState,
    items: bill.items,
    taxable_total: bill.taxableTotal,
    cgst_total: bill.cgstTotal,
    sgst_total: bill.sgstTotal,
    igst_total: bill.igstTotal,
    other_charges: bill.otherCharges,
    round_off: bill.roundOff,
    total_amount: bill.totalAmount,
    itc_eligible: bill.itcEligible,
    notes: bill.notes || null,
  });
  if (error) throw error;
}

export async function deletePurchaseBill(orgId: string, id: string): Promise<void> {
  const { error } = await supabase.from('purchase_bills').delete().eq('org_id', orgId).eq('id', id);
  if (error) throw error;
}

// ─── Expenses ──────────────────────────────────────────────────────────────────

export async function loadExpenses(orgId: string): Promise<Expense[]> {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .eq('org_id', orgId)
    .order('date', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id as string,
    amount: Number(r.amount),
    date: fromDbDate(r.date as string),
    time: fromDbTime(r.time as string),
    notes: (r.notes as string) ?? '',
    createdBy: r.created_by as string,
    createdAt: r.created_at as string,
  }));
}

export async function saveExpense(
  orgId: string,
  id: string,
  amount: number,
  date: string,
  time: string,
  notes: string,
  createdBy: string,
): Promise<void> {
  const { error } = await supabase.from('expenses').insert({
    id,
    org_id: orgId,
    amount,
    date: toDbDate(date),
    time: `${time}:00`,
    notes,
    created_by: createdBy,
  });
  if (error) throw error;
}

export async function deleteExpense(id: string): Promise<void> {
  const { error } = await supabase.from('expenses').delete().eq('id', id);
  if (error) throw error;
}

// ─── Employees ────────────────────────────────────────────────────────────────

export async function loadEmployees(orgId: string): Promise<Employee[]> {
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .eq('org_id', orgId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map(r => ({
    id: r.id as string,
    name: r.name as string,
    role: (r.role as string) ?? '',
    monthlySalary: Number(r.monthly_salary),
    employmentStartDate: fromDbDate(r.employment_start_date as string),
    isActive: r.is_active as boolean,
    createdBy: (r.created_by as string) ?? '',
    createdAt: r.created_at as string,
  }));
}

export async function saveEmployee(orgId: string, employee: Employee): Promise<void> {
  const { error } = await supabase.from('employees').insert({
    id: employee.id,
    org_id: orgId,
    name: employee.name,
    role: employee.role,
    monthly_salary: employee.monthlySalary,
    employment_start_date: toDbDate(employee.employmentStartDate),
    is_active: employee.isActive,
    created_by: employee.createdBy || null,
  });
  if (error) throw error;
}

export async function updateEmployee(
  id: string,
  data: Partial<Pick<Employee, 'name' | 'role' | 'monthlySalary' | 'isActive'>>,
): Promise<void> {
  const update: Record<string, unknown> = {};
  if (data.name !== undefined) update.name = data.name;
  if (data.role !== undefined) update.role = data.role;
  if (data.monthlySalary !== undefined) update.monthly_salary = data.monthlySalary;
  if (data.isActive !== undefined) update.is_active = data.isActive;
  const { error } = await supabase.from('employees').update(update).eq('id', id);
  if (error) throw error;
}

// Cascades to employee_leaves, employee_advances and salary_records via FK on delete cascade.
export async function deleteEmployee(id: string): Promise<void> {
  const { error } = await supabase.from('employees').delete().eq('id', id);
  if (error) throw error;
}

// ─── Employee Leaves ──────────────────────────────────────────────────────────

export async function loadEmployeeLeaves(orgId: string): Promise<EmployeeLeave[]> {
  const { data, error } = await supabase
    .from('employee_leaves')
    .select('*')
    .eq('org_id', orgId)
    .order('date', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(r => ({
    id: r.id as string,
    employeeId: r.employee_id as string,
    date: fromDbDate(r.date as string),
    isHalfDay: r.is_half_day as boolean,
    notes: (r.notes as string) ?? '',
    createdAt: r.created_at as string,
  }));
}

export async function saveEmployeeLeave(orgId: string, leave: EmployeeLeave): Promise<void> {
  const { error } = await supabase.from('employee_leaves').insert({
    id: leave.id,
    org_id: orgId,
    employee_id: leave.employeeId,
    date: toDbDate(leave.date),
    is_half_day: leave.isHalfDay,
    notes: leave.notes,
  });
  if (error) throw error;
}

export async function deleteEmployeeLeave(id: string): Promise<void> {
  const { error } = await supabase.from('employee_leaves').delete().eq('id', id);
  if (error) throw error;
}

// ─── Employee Advances ────────────────────────────────────────────────────────

export async function loadEmployeeAdvances(orgId: string): Promise<EmployeeAdvance[]> {
  const { data, error } = await supabase
    .from('employee_advances')
    .select('*')
    .eq('org_id', orgId)
    .order('date', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(r => ({
    id: r.id as string,
    employeeId: r.employee_id as string,
    amount: Number(r.amount),
    date: fromDbDate(r.date as string),
    notes: (r.notes as string) ?? '',
    createdAt: r.created_at as string,
  }));
}

export async function saveEmployeeAdvance(orgId: string, advance: EmployeeAdvance): Promise<void> {
  const { error } = await supabase.from('employee_advances').insert({
    id: advance.id,
    org_id: orgId,
    employee_id: advance.employeeId,
    amount: advance.amount,
    date: toDbDate(advance.date),
    notes: advance.notes,
  });
  if (error) throw error;
}

export async function deleteEmployeeAdvance(id: string): Promise<void> {
  const { error } = await supabase.from('employee_advances').delete().eq('id', id);
  if (error) throw error;
}

// ─── Salary Records ───────────────────────────────────────────────────────────

export async function loadSalaryRecords(orgId: string): Promise<SalaryRecord[]> {
  const { data, error } = await supabase
    .from('salary_records')
    .select('*')
    .eq('org_id', orgId)
    .order('month', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(r => ({
    id: r.id as string,
    employeeId: r.employee_id as string,
    month: r.month as string,
    grossSalary: Number(r.gross_salary),
    workingDays: Number(r.working_days),
    leaveDays: Number(r.leave_days),
    leaveDeduction: Number(r.leave_deduction),
    advanceDeducted: Number(r.advance_deducted),
    bonusAmount: Number(r.bonus_amount),
    netPayable: Number(r.net_payable),
    amountPaid: Number(r.amount_paid),
    notes: (r.notes as string) ?? '',
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  }));
}

export async function upsertSalaryRecord(orgId: string, record: SalaryRecord): Promise<void> {
  const { error } = await supabase.from('salary_records').upsert(
    {
      id: record.id,
      org_id: orgId,
      employee_id: record.employeeId,
      month: record.month,
      gross_salary: record.grossSalary,
      working_days: record.workingDays,
      leave_days: record.leaveDays,
      leave_deduction: record.leaveDeduction,
      advance_deducted: record.advanceDeducted,
      bonus_amount: record.bonusAmount,
      net_payable: record.netPayable,
      amount_paid: record.amountPaid,
      notes: record.notes,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'employee_id,month' },
  );
  if (error) throw error;
}
