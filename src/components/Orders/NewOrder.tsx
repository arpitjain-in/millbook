import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, Plus, Minus, AlertTriangle, CheckCircle2, ChevronRight, Eye, Printer, Truck,
  FileText, RotateCcw,
} from 'lucide-react';
import { useStore } from '../../store/useStore';
import {
  PRODUCTS, PACKAGING_MATERIALS, PRODUCT_CATEGORIES, getRawMaterialId, applyTwinPackSplit, getReadyStockNeeds,
} from '../../data/products';
import { calcGST, isInterState } from '../../utils/gst';
import { fmtINR } from '../../utils/format';
import { buildThermalText, buildCustomerCopyText, buildA4Html, buildA4HalfHtml } from '../../utils/invoice';
import { printThermal, printHtml } from '../../utils/print';
import { Invoice, ProductSKU } from '../../types';
import Layout from '../Layout/Layout';
import EwayBillModal from '../Invoices/EwayBillModal';
import logoUrl from '../../assets/company-logo-v1.png';

// ─── Helpers ───────────────────────────────────────────────────────────────

const STEP_LABELS = ['Customer', 'Rates (₹/kg)', 'Quantities', 'Review Bill', 'Submit & Print'];

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmtKg = (kg: number) => (kg % 1 === 0 ? kg.toFixed(0) : kg.toFixed(1));

/** Short label for a SKU row, e.g. "26 kg Bag" or "AT30-HB3". */
const skuLabel = (sku: ProductSKU) => ((sku.innerSkuId || sku.useIdAsLabel) ? `${sku.id} · ${sku.variant}` : sku.variant);

/** Bundle SKUs (AT30 outer bags) draw ready stock from their inner SKU. */
const stockUnitFor = (sku: ProductSKU) =>
  sku.innerSkuId && sku.innerSkuQty ? { id: sku.innerSkuId, qtyPerUnit: sku.innerSkuQty } : { id: sku.id, qtyPerUnit: 1 };

const SELLABLE = PRODUCTS.filter(p => !p.hidden);
const GROUPS = PRODUCT_CATEGORIES
  .map(cat => ({ category: cat, skus: SELLABLE.filter(p => p.product === cat) }))
  .filter(g => g.skus.length > 0);

// ─── Step indicator ────────────────────────────────────────────────────────

function Steps({ step, onJump }: { step: number; onJump: (s: number) => void }) {
  return (
    <div className="flex items-center flex-wrap gap-y-2 mb-6">
      {STEP_LABELS.map((label, i) => {
        const n = i + 1;
        const done = step > n;
        return (
          <React.Fragment key={n}>
            <button
              type="button"
              disabled={!done}
              onClick={() => onJump(n)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${
                step === n ? 'bg-indigo-600 text-white font-semibold' :
                done ? 'bg-green-50 text-green-700 font-medium hover:bg-green-100' :
                'bg-gray-100 text-gray-400 cursor-default'
              }`}
            >
              <span className={`w-5 h-5 rounded-full text-xs flex items-center justify-center font-bold ${
                step === n ? 'bg-white text-indigo-600' : done ? 'bg-green-500 text-white' : 'bg-gray-300 text-white'
              }`}>{done ? '✓' : n}</span>
              {label}
            </button>
            {n < STEP_LABELS.length && <ChevronRight size={16} className="text-gray-300 mx-1" />}
          </React.Fragment>
        );
      })}
    </div>
  );
}

// ─── Quantity stepper ──────────────────────────────────────────────────────

function QtyStepper({ value, short, onChange }: { value: number; short?: boolean; onChange: (n: number) => void }) {
  const active = value > 0;
  const tone = short
    ? 'border-red-300 bg-red-50'
    : active ? 'border-indigo-300 bg-indigo-50' : 'border-gray-200 bg-white hover:border-gray-300';
  const btn = 'h-8 w-8 shrink-0 rounded-md flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-default';
  return (
    <div className={`inline-flex items-center gap-0.5 p-0.5 rounded-lg border transition-colors focus-within:ring-2 focus-within:ring-indigo-200 ${tone}`}>
      <button
        type="button" aria-label="Decrease" tabIndex={-1} onMouseDown={e => e.preventDefault()}
        disabled={!active}
        onClick={() => onChange(Math.max(0, value - 1))}
        className={`${btn} text-gray-500 hover:bg-white hover:text-gray-700`}
      >
        <Minus size={14} strokeWidth={2.5} />
      </button>
      <input
        type="text" inputMode="numeric" aria-label="Quantity" placeholder="0"
        value={value || ''}
        onChange={e => onChange(Math.max(0, parseInt(e.target.value.replace(/\D/g, ''), 10) || 0))}
        onKeyDown={e => {
          if (e.key === 'ArrowUp') { e.preventDefault(); onChange(value + 1); }
          if (e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value - 1)); }
        }}
        onFocus={e => e.target.select()}
        className={`w-12 h-8 bg-transparent text-center text-sm font-semibold tabular-nums outline-none placeholder:text-gray-300 placeholder:font-normal ${
          short ? 'text-red-700' : active ? 'text-indigo-700' : 'text-gray-700'
        }`}
      />
      <button
        type="button" aria-label="Increase" tabIndex={-1} onMouseDown={e => e.preventDefault()}
        onClick={() => onChange(value + 1)}
        className={`${btn} ${short ? 'bg-red-600 text-white hover:bg-red-700' : active ? 'bg-indigo-600 text-white hover:bg-indigo-700' : 'text-indigo-600 hover:bg-indigo-50'}`}
      >
        <Plus size={14} strokeWidth={2.5} />
      </button>
    </div>
  );
}

// ─── Stock alerts (raw material / packaging) ───────────────────────────────

interface Alert { label: string; required: number; available: number; }

function getStockAlerts(
  items: { skuId: string; quantity: number }[],
  rawStock: Record<string, number>,
  pkgStock: Record<string, number>,
): Alert[] {
  const alerts: Alert[] = [];
  const rawNeeded: Record<string, number> = {};
  const pkgNeeded: Record<string, number> = {};
  for (const item of items) {
    const sku = PRODUCTS.find(p => p.id === item.skuId);
    if (!sku) continue;
    const rawId = getRawMaterialId(sku.productId);
    rawNeeded[rawId] = (rawNeeded[rawId] ?? 0) + sku.weight * item.quantity;
    pkgNeeded[sku.packagingId] = (pkgNeeded[sku.packagingId] ?? 0) + item.quantity;
  }
  const names: Record<string, string> = { 'RM-WF': 'Shikharji Atta', 'RM-BS': 'Shikharji Besan', 'RM-DL': 'Shikharji Dalia', 'RM-BR': 'Shikharji Bran' };
  for (const [id, needed] of Object.entries(rawNeeded)) {
    const avail = rawStock[id] ?? 0;
    if (avail < needed) alerts.push({ label: `${names[id] ?? id} (Bulk kg)`, required: needed, available: avail });
  }
  for (const [id, needed] of Object.entries(pkgNeeded)) {
    const avail = pkgStock[id] ?? 0;
    if (avail < needed) alerts.push({ label: PACKAGING_MATERIALS.find(p => p.id === id)?.name ?? id, required: needed, available: avail });
  }
  return alerts;
}

// ─── Sale date (DD/MM/YYYY entry) ──────────────────────────────────────────

function parseSaleDate(raw: string): { iso?: string; error?: string } {
  const m = raw.match(/^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/(\d{4})$/);
  if (!m) return { error: 'Enter a valid date as DD/MM/YYYY' };
  const [, dd, mm, yyyy] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  if (d.getFullYear() !== Number(yyyy) || d.getMonth() + 1 !== Number(mm) || d.getDate() !== Number(dd)) {
    return { error: 'Invalid date' };
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (d > today) return { error: 'Date cannot be in the future' };
  return { iso: `${yyyy}-${mm}-${dd}` };
}

function todayDisplay() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

// ─── Component ─────────────────────────────────────────────────────────────

interface NewOrderProps {
  // 'order' builds a real, stock-checked invoice; 'proforma' builds a
  // non-binding quote. The two modes keep entirely separate draft carts
  // (currentOrder vs currentProforma in the store) so building one never
  // touches the other. Proforma mode never blocks on ready stock.
  mode?: 'order' | 'proforma';
}

export default function NewOrder({ mode = 'order' }: NewOrderProps) {
  const {
    customers, currentOrder: currentOrderDraft, currentProforma, businessProfile,
    orderStep, proformaStep,
    setOrderStep, setProformaStep,
    setOrderCustomer, setProformaCustomer,
    upsertCartItem, upsertProformaCartItem,
    removeCartItem, removeProformaCartItem,
    generateInvoice, generateProformaInvoice,
    setOrderGst, setProformaGst,
    setOrderDiscount, setProformaDiscount,
    setOrderCharges, setProformaCharges,
    clearOrder, clearProforma,
    rawMaterialStock, packagingStock, readyStock, navigate,
  } = useStore();

  const isProforma = mode === 'proforma';
  const currentOrder   = isProforma ? currentProforma : currentOrderDraft;
  const storeStep      = isProforma ? proformaStep : orderStep;
  const setStep        = isProforma ? setProformaStep : setOrderStep;
  const setCustomer    = isProforma ? setProformaCustomer : setOrderCustomer;
  const upsertItem     = isProforma ? upsertProformaCartItem : upsertCartItem;
  const removeItem     = isProforma ? removeProformaCartItem : removeCartItem;
  const setGstEnabled  = isProforma ? setProformaGst : setOrderGst;
  const setDiscount    = isProforma ? setProformaDiscount : setOrderDiscount;
  const setCharges     = isProforma ? setProformaCharges : setOrderCharges;
  const clearDraft     = isProforma ? clearProforma : clearOrder;

  const cart = currentOrder?.items ?? [];
  const cartQty = (skuId: string) => cart.find(i => i.skuId === skuId)?.quantity ?? 0;

  // Generated invoice — once set, the page shows the print options (step 5).
  const [generated, setGenerated] = useState<Invoice | null>(null);
  const [ewbOpen, setEwbOpen] = useState(false);
  const step = generated ? 5 : Math.min(Math.max(storeStep, 1), 5);

  // Each step starts at the top of the page.
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => { topRef.current?.scrollIntoView({ block: 'start' }); }, [step]);

  // ── Step 1 state ──
  const [custSearch, setCustSearch] = useState('');

  // ── Step 2 state: ₹/kg per SKU, kept as text so the field can be edited freely.
  // Starts empty: the user types every rate. Only rates already in a resumed
  // draft (the cart) are kept.
  const [perKg, setPerKg] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const sku of SELLABLE) {
      const unitRate = cart.find(i => i.skuId === sku.id)?.rate ?? 0;
      init[sku.id] = unitRate > 0 && sku.weight > 0 ? String(r2(unitRate / sku.weight)) : '';
    }
    return init;
  });
  // Exact unit rates from the resumed cart, used until the user edits that
  // SKU's ₹/kg — so a ₹755 bag stays ₹755 rather than 30.08 × 25.1 = ₹755.01.
  const [exactRate, setExactRate] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const sku of SELLABLE) {
      const r = cart.find(i => i.skuId === sku.id)?.rate ?? 0;
      if (r > 0) init[sku.id] = r;
    }
    return init;
  });
  const [groupRate, setGroupRate] = useState<Record<string, string>>({});
  const unitRate = (sku: ProductSKU) =>
    exactRate[sku.id] ?? r2((parseFloat(perKg[sku.id]) || 0) * sku.weight);

  // ── Step 4 state ──
  const [transportInput, setTransportInput] = useState(() => currentOrder?.transportCharges ? String(currentOrder.transportCharges) : '');
  const [loadingInput, setLoadingInput] = useState(() => currentOrder?.loadingCharges ? String(currentOrder.loadingCharges) : '');
  const [saleDateDisplay, setSaleDateDisplay] = useState(todayDisplay);
  const saleDate = parseSaleDate(saleDateDisplay);

  const activeCustomers = customers.filter(c => c.active);
  const filteredCustomers = activeCustomers.filter(c => {
    const q = custSearch.toLowerCase();
    return c.name.toLowerCase().includes(q) || (c.firmName ?? '').toLowerCase().includes(q) || c.mobile.includes(q);
  });
  const selectedCustomer = customers.find(c => c.id === currentOrder?.customerId);

  // ── Rate changes keep cart lines in sync ──
  const applyPerKg = (sku: ProductSKU, value: string, exact?: number) => {
    setPerKg(p => ({ ...p, [sku.id]: value }));
    setExactRate(p => {
      const next = { ...p };
      if (exact && exact > 0) next[sku.id] = exact; else delete next[sku.id];
      return next;
    });
    const qty = cartQty(sku.id);
    const rate = exact && exact > 0 ? exact : r2((parseFloat(value) || 0) * sku.weight);
    if (qty > 0) {
      if (rate > 0) upsertItem(sku.id, qty, rate);
      else removeItem(sku.id);
    }
  };

  const applyGroupRate = (category: string) => {
    const v = groupRate[category];
    if (!v || !(parseFloat(v) > 0)) return;
    GROUPS.find(g => g.category === category)?.skus.forEach(sku => applyPerKg(sku, v));
  };

  const clearAllRates = () => {
    SELLABLE.forEach(sku => applyPerKg(sku, ''));
    setGroupRate({});
  };

  const pricedCount = SELLABLE.filter(s => unitRate(s) > 0).length;

  // ── Quantity changes ──
  const setQty = (sku: ProductSKU, qty: number) => {
    const rate = unitRate(sku);
    if (qty > 0 && rate > 0) upsertItem(sku.id, qty, rate);
    else removeItem(sku.id);
  };

  // Ready-stock shortage per stock unit, for the whole cart.
  const cartNeeds = useMemo(() => getReadyStockNeeds(cart), [cart]);
  const shortageFor = (sku: ProductSKU) => {
    const { id } = stockUnitFor(sku);
    return Math.max(0, (cartNeeds[id] ?? 0) - (readyStock[id] ?? 0));
  };
  const hasShortage = !isProforma && Object.entries(cartNeeds).some(([id, need]) => need > (readyStock[id] ?? 0));

  // ── Bill calculations ──
  const gstEnabled = currentOrder?.gstEnabled ?? (businessProfile?.gstEnabled ?? false);
  const inter = gstEnabled && businessProfile && selectedCustomer
    ? isInterState(businessProfile.state, selectedCustomer.state)
    : false;

  const lines = applyTwinPackSplit(cart).map(item => {
    const sku = PRODUCTS.find(p => p.id === item.skuId)!;
    const tv = item.quantity * item.rate;
    const gstRate = sku.weight > 25 ? 0 : sku.gstRate;
    const { cgst, sgst, igst } = gstEnabled ? calcGST(tv, gstRate, inter) : { cgst: 0, sgst: 0, igst: 0 };
    return { ...item, sku, taxableValue: tv, cgst, sgst, igst, lineTotal: tv + cgst + sgst + igst };
  });
  const subtotal  = lines.reduce((a, i) => a + i.taxableValue, 0);
  const cgstTotal = lines.reduce((a, i) => a + i.cgst, 0);
  const sgstTotal = lines.reduce((a, i) => a + i.sgst, 0);
  const igstTotal = lines.reduce((a, i) => a + i.igst, 0);
  const preDiscount = subtotal + cgstTotal + sgstTotal + igstTotal;
  const discountType  = currentOrder?.discountType;
  const discountValue = currentOrder?.discountValue ?? 0;
  const discountAmount = discountType && discountValue > 0
    ? (discountType === 'percent' ? parseFloat((preDiscount * discountValue / 100).toFixed(2)) : discountValue)
    : 0;
  const transportCharges = currentOrder?.transportCharges ?? 0;
  const loadingCharges   = currentOrder?.loadingCharges ?? 0;
  const beforeRound = preDiscount - discountAmount + transportCharges + loadingCharges;
  const grandTotal = Math.round(beforeRound);
  const roundOff = r2(grandTotal - beforeRound);
  const gstTotal = r2(cgstTotal + sgstTotal + igstTotal);
  /** GST rate and amount for one product line, as the bill will charge it. */
  const lineGst = (sku: ProductSKU, taxable: number) => {
    const rate = !gstEnabled ? 0 : sku.weight > 25 ? 0 : sku.gstRate;
    const g = calcGST(taxable, rate, inter);
    return { rate, amount: g.cgst + g.sgst + g.igst };
  };
  const totalKg = cart.reduce((s, ci) => s + (PRODUCTS.find(p => p.id === ci.skuId)?.weight ?? 0) * ci.quantity, 0);
  const totalUnits = cart.reduce((s, ci) => s + ci.quantity, 0);

  const stockAlerts = useMemo(
    () => getStockAlerts(cart, rawMaterialStock, packagingStock),
    [cart, rawMaterialStock, packagingStock],
  );

  // ── Submit ──
  const handleSubmit = () => {
    if (!saleDate.iso) return;
    const inv = isProforma ? generateProformaInvoice(saleDate.iso) : generateInvoice(saleDate.iso, { stay: true });
    if (inv) setGenerated(inv);
  };

  const startAnother = () => {
    if (isProforma) clearDraft();
    setGenerated(null);
    setStep(1);
    setTransportInput('');
    setLoadingInput('');
    setSaleDateDisplay(todayDisplay());
  };

  const card = 'bg-white rounded-xl shadow-sm border border-gray-100';
  const btnPrimary = 'bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-lg text-sm font-semibold';
  const btnBack = 'border border-gray-300 text-gray-600 px-5 py-2.5 rounded-lg text-sm hover:bg-gray-50';

  const customerBanner = selectedCustomer && (
    <div className="mb-4 flex items-center gap-2 bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-2">
      <CheckCircle2 size={16} className="text-indigo-500 shrink-0" />
      <span className="text-sm text-indigo-800">
        Customer: <span className="font-semibold">{selectedCustomer.firmName || selectedCustomer.name}</span>
        {selectedCustomer.firmName && <span className="text-indigo-600"> ({selectedCustomer.name})</span>}
        <span className="text-indigo-500"> · {selectedCustomer.city}</span>
      </span>
    </div>
  );

  const proformaBanner = isProforma && step < 5 && (
    <div className="mb-4 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2">
      <Eye size={16} className="text-amber-600 shrink-0" />
      <span className="text-sm text-amber-800">
        Building a <span className="font-semibold">Proforma Invoice</span> — a non-binding quote. Stock is not checked or deducted.
      </span>
    </div>
  );

  return (
    <Layout title={isProforma ? 'Proforma Invoice' : 'New Order'}>
      <div ref={topRef} className="scroll-mt-24" />
      <Steps step={step} onJump={n => !generated && setStep(n)} />
      {proformaBanner}

      {/* ─── Step 1: Customer ─── */}
      {step === 1 && (
        <div className="max-w-xl">
          <div className={`${card} p-6`}>
            <h2 className="font-semibold text-gray-700 mb-4">Step 1 · Select Customer</h2>
            <div className="relative mb-4">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                autoFocus
                value={custSearch}
                onChange={e => setCustSearch(e.target.value)}
                placeholder="Search by name, business name or phone..."
                className="w-full border border-gray-300 rounded-lg pl-9 pr-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-gray-100 border border-gray-100 rounded-lg">
              {filteredCustomers.length === 0 ? (
                <div className="py-4 text-center text-sm text-gray-400">No customers found</div>
              ) : filteredCustomers.map(c => {
                const sel = currentOrder?.customerId === c.id;
                return (
                  <button
                    key={c.id}
                    onClick={() => setCustomer(c.id)}
                    onDoubleClick={() => { setCustomer(c.id); setStep(2); }}
                    className={`w-full px-4 py-3 text-left transition-colors ${sel ? 'bg-indigo-50 ring-1 ring-inset ring-indigo-300' : 'hover:bg-gray-50'}`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-gray-800 text-sm">{c.firmName || c.name}</div>
                        {c.firmName && <div className="text-xs text-gray-600">{c.name}</div>}
                        <div className="text-xs text-gray-400">{c.mobile} · {c.city}</div>
                        {sel && c.openingBalance > 0 && (
                          <div className="text-xs text-amber-600 mt-0.5">⚠ Outstanding: {fmtINR(c.openingBalance)}</div>
                        )}
                      </div>
                      {sel ? <CheckCircle2 size={18} className="text-indigo-500" /> : <span className="text-xs text-gray-400">{c.paymentTerms}</span>}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex items-center justify-between">
              <button onClick={() => navigate('customer-form')} className="text-indigo-600 text-sm hover:underline flex items-center gap-1">
                <Plus size={14} /> Add New Customer
              </button>
              <button disabled={!selectedCustomer} onClick={() => setStep(2)} className={btnPrimary}>
                Next: Rates →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Step 2: Rates per kg ─── */}
      {step === 2 && (
        <div className="max-w-3xl">
          {customerBanner}
          <div className={`${card} p-6`}>
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-semibold text-gray-700">Step 2 · Set Rate per kg</h2>
              {pricedCount > 0 && (
                <button onClick={clearAllRates} className="text-xs text-gray-500 hover:text-red-600 flex items-center gap-1">
                  <RotateCcw size={12} /> Clear all rates
                </button>
              )}
            </div>
            <p className="text-xs text-gray-400 mb-4">Enter ₹ per kg. The bag / pouch rate is calculated automatically. Leave blank for products you are not selling.</p>

            <div className="space-y-5">
              {GROUPS.map(g => (
                <div key={g.category}>
                  <div className="flex items-center gap-3 mb-2">
                    <span className="text-sm font-bold text-gray-700">{g.category}</span>
                    <div className="flex-1 h-px bg-gray-200" />
                    <span className="text-xs text-gray-400">Same rate for all:</span>
                    <input
                      type="number" min="0" step="0.01" placeholder="₹/kg"
                      value={groupRate[g.category] ?? ''}
                      onChange={e => setGroupRate(p => ({ ...p, [g.category]: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter') applyGroupRate(g.category); }}
                      className="w-20 border border-gray-300 rounded-md px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    />
                    <button onClick={() => applyGroupRate(g.category)} className="text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1 rounded-md">Apply</button>
                  </div>
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-gray-50">
                      {g.skus.map(sku => {
                        const rate = unitRate(sku);
                        return (
                          <tr key={sku.id}>
                            <td className="py-1.5 pr-2 text-gray-700">{skuLabel(sku)}</td>
                            <td className="py-1.5 pr-2 text-gray-400 text-xs w-16 text-right">{sku.weight} kg</td>
                            <td className="py-1.5 pr-2 w-36">
                              <div className="relative">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs">₹</span>
                                <input
                                  type="number" min="0" step="0.01" placeholder="0.00"
                                  value={perKg[sku.id] ?? ''}
                                  onChange={e => applyPerKg(sku, e.target.value)}
                                  className="w-full border border-gray-300 rounded-md pl-6 pr-9 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-indigo-400"
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 text-xs">/kg</span>
                              </div>
                            </td>
                            <td className={`py-1.5 w-40 text-right text-sm ${rate > 0 ? 'text-indigo-700 font-semibold' : 'text-gray-300'}`}>
                              {rate > 0 ? `${fmtINR(rate, true)} / ${sku.unit.toLowerCase()}` : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-between">
              <button onClick={() => setStep(1)} className={btnBack}>← Back</button>
              <div className="flex items-center gap-3">
                <span className="text-xs text-gray-400">{pricedCount} of {SELLABLE.length} products priced</span>
                <button disabled={pricedCount === 0} onClick={() => setStep(3)} className={btnPrimary}>Next: Quantities →</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Step 3: Quantities ─── */}
      {step === 3 && (
        <div className="max-w-3xl pb-24">
          {customerBanner}
          <div className={`${card} p-6`}>
            <h2 className="font-semibold text-gray-700 mb-1">Step 3 · Enter Quantities</h2>
            <p className="text-xs text-gray-400 mb-4">Only products with a rate are shown. Change rates in step 2.</p>

            <div className="space-y-5">
              {GROUPS.map(g => {
                const skus = g.skus.filter(s => unitRate(s) > 0);
                if (skus.length === 0) return null;
                return (
                  <div key={g.category}>
                    <div className="flex items-center gap-3 mb-2">
                      <span className="text-sm font-bold text-gray-700">{g.category}</span>
                      <div className="flex-1 h-px bg-gray-200" />
                    </div>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-xs text-gray-400">
                          <th className="text-left font-medium pb-1">Product</th>
                          <th className="text-right font-medium pb-1">Rate</th>
                          {!isProforma && <th className="text-right font-medium pb-1 pl-3 whitespace-nowrap">In stock</th>}
                          <th className="text-center font-medium pb-1">Qty</th>
                          <th className="text-right font-medium pb-1">Amount</th>
                          {gstEnabled && <th className="text-right font-medium pb-1 pl-3">GST</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {skus.map(sku => {
                          const qty = cartQty(sku.id);
                          const rate = unitRate(sku);
                          const { id: stockId, qtyPerUnit } = stockUnitFor(sku);
                          const inStock = Math.floor((readyStock[stockId] ?? 0) / qtyPerUnit);
                          const short = !isProforma && qty > 0 ? shortageFor(sku) : 0;
                          return (
                            <tr key={sku.id} className={qty > 0 ? (short > 0 ? 'bg-red-50' : 'bg-indigo-50/50') : ''}>
                              <td className="py-1.5 pl-1 text-gray-700">
                                {skuLabel(sku)}
                                {short > 0 && (
                                  <div className="text-[11px] text-red-600 font-medium flex items-center gap-1">
                                    <AlertTriangle size={11} /> Short by {short} in ready stock
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 text-right text-gray-500 text-xs whitespace-nowrap">{fmtINR(rate, true)}</td>
                              {!isProforma && (
                                <td className={`py-1.5 pl-3 text-right text-xs ${inStock <= 0 ? 'text-red-500' : 'text-gray-400'}`}>{inStock}</td>
                              )}
                              <td className="py-1.5 w-36">
                                <div className="flex justify-center">
                                  <QtyStepper value={qty} short={short > 0} onChange={n => setQty(sku, n)} />
                                </div>
                              </td>
                              <td className={`py-1.5 pr-1 text-right w-28 ${qty > 0 ? 'font-semibold text-gray-800' : 'text-gray-300'}`}>
                                {qty > 0 ? fmtINR(qty * rate, true) : '—'}
                              </td>
                              {gstEnabled && (() => {
                                const g = lineGst(sku, qty * rate);
                                return (
                                  <td className="py-1.5 pl-3 pr-1 text-right w-24 whitespace-nowrap">
                                    {g.rate > 0 ? (
                                      <>
                                        <div className={qty > 0 ? 'text-gray-700' : 'text-gray-300'}>{qty > 0 ? fmtINR(g.amount, true) : '—'}</div>
                                        <div className="text-[10px] text-gray-400">{g.rate}%</div>
                                      </>
                                    ) : <span className="text-xs text-gray-400">Nil</span>}
                                  </td>
                                );
                              })()}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Sticky summary bar */}
          <div className="fixed bottom-0 left-0 right-0 z-40 bg-white border-t-2 border-indigo-200 shadow-[0_-4px_24px_rgba(0,0,0,0.10)]">
            <div className="max-w-screen-xl mx-auto px-6 py-3 flex items-center justify-end gap-6 flex-wrap">
              <div className="text-sm text-gray-500">
                {cart.length} product{cart.length === 1 ? '' : 's'} · {totalUnits} units · {fmtKg(totalKg)} kg
              </div>
              <div className="text-sm">
                <span className="text-gray-500">Taxable </span>
                <span className="font-semibold text-gray-800">{fmtINR(subtotal, true)}</span>
              </div>
              {gstEnabled && (
                <div className="text-sm" title={inter ? 'IGST' : `CGST ${fmtINR(cgstTotal, true)} + SGST ${fmtINR(sgstTotal, true)}`}>
                  <span className="text-gray-500">{inter ? 'IGST' : 'GST'} </span>
                  <span className="font-semibold text-gray-800">{fmtINR(gstTotal, true)}</span>
                </div>
              )}
              <div className="text-sm">
                <span className="text-gray-500">Total </span>
                <span className="font-bold text-indigo-700 text-base">{fmtINR(preDiscount, true)}</span>
              </div>
              {hasShortage && (
                <div className="text-xs text-red-600 font-medium flex items-center gap-1"><AlertTriangle size={12} /> Not enough ready stock</div>
              )}
              <button onClick={() => setStep(2)} className={btnBack}>← Rates</button>
              <button disabled={cart.length === 0 || hasShortage} onClick={() => setStep(4)} className={btnPrimary}>Next: Review Bill →</button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Step 4: Review bill ─── */}
      {step === 4 && selectedCustomer && (
        <div className="max-w-3xl space-y-4">
          <div className={`${card} p-5`}>
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs text-gray-500 uppercase font-medium">Bill To</div>
                <div className="font-bold text-gray-800">{selectedCustomer.firmName || selectedCustomer.name}</div>
                {selectedCustomer.firmName && <div className="text-sm text-gray-600">{selectedCustomer.name}</div>}
                <div className="text-sm text-gray-500">{selectedCustomer.mobile} · {selectedCustomer.city}, {selectedCustomer.state}</div>
                {selectedCustomer.gstin && <div className="text-xs text-gray-500">GSTIN: {selectedCustomer.gstin}</div>}
              </div>
              <span className={`px-2 py-1 rounded-full text-xs font-bold ${
                !gstEnabled ? 'bg-gray-100 text-gray-500' : inter ? 'bg-orange-100 text-orange-700' : 'bg-green-100 text-green-700'
              }`}>
                {!gstEnabled ? 'GST Disabled' : inter ? 'IGST (Inter-State)' : 'CGST + SGST (Intra-State)'}
              </span>
            </div>
            <div className="mt-4 pt-3 border-t flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-gray-700">Apply GST on this order</div>
                <div className="text-xs text-gray-400">Override the default GST setting for this order only</div>
              </div>
              <button
                type="button"
                onClick={() => setGstEnabled(!gstEnabled)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${gstEnabled ? 'bg-indigo-600' : 'bg-gray-300'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${gstEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          </div>

          {/* Items */}
          <div className={`${card} overflow-hidden`}>
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b">
                <tr>
                  {['#', 'Product', 'Qty', 'Weight', '₹/kg', 'Rate', ...(gstEnabled ? ['GST'] : []), 'Amount'].map(h => (
                    <th key={h} className={`px-3 py-2.5 text-xs font-medium text-gray-500 uppercase ${['#', 'Product'].includes(h) ? 'text-left' : 'text-right'}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {lines.map((item, idx) => (
                  <tr key={item.skuId}>
                    <td className="px-3 py-2.5 text-gray-400">{idx + 1}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-gray-800">{item.sku.product}</div>
                      <div className="text-xs text-gray-500">{skuLabel(item.sku)}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right">{item.quantity} {item.sku.unit}</td>
                    <td className="px-3 py-2.5 text-right text-gray-600">{fmtKg(item.sku.weight * item.quantity)} kg</td>
                    <td className="px-3 py-2.5 text-right text-gray-600">{item.sku.weight > 0 ? fmtINR(r2(item.rate / item.sku.weight), true) : '—'}</td>
                    <td className="px-3 py-2.5 text-right">{fmtINR(item.rate, true)}</td>
                    {gstEnabled && <td className="px-3 py-2.5 text-right text-gray-500">{fmtINR(item.cgst + item.sgst + item.igst, true)}</td>}
                    <td className="px-3 py-2.5 text-right font-semibold">{fmtINR(item.lineTotal, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="border-t px-4 py-4 space-y-1 text-sm">
              <div className="flex justify-end gap-8 text-gray-600"><span>Subtotal (Taxable)</span><span className="w-28 text-right">{fmtINR(subtotal, true)}</span></div>
              {gstEnabled && inter && (
                <div className="flex justify-end gap-8 text-gray-600"><span>IGST</span><span className="w-28 text-right">{fmtINR(igstTotal, true)}</span></div>
              )}
              {gstEnabled && !inter && (
                <>
                  <div className="flex justify-end gap-8 text-gray-600"><span>CGST</span><span className="w-28 text-right">{fmtINR(cgstTotal, true)}</span></div>
                  <div className="flex justify-end gap-8 text-gray-600"><span>SGST</span><span className="w-28 text-right">{fmtINR(sgstTotal, true)}</span></div>
                </>
              )}
              {discountAmount > 0 && (
                <div className="flex justify-end gap-8 text-green-600">
                  <span>Discount {discountType === 'percent' ? `(${discountValue}%)` : '(Flat)'}</span>
                  <span className="w-28 text-right">– {fmtINR(discountAmount, true)}</span>
                </div>
              )}
              {transportCharges > 0 && (
                <div className="flex justify-end gap-8 text-orange-700"><span>Transport</span><span className="w-28 text-right">+ {fmtINR(transportCharges, true)}</span></div>
              )}
              {loadingCharges > 0 && (
                <div className="flex justify-end gap-8 text-orange-700"><span>Loading / Unloading</span><span className="w-28 text-right">+ {fmtINR(loadingCharges, true)}</span></div>
              )}
              {roundOff !== 0 && (
                <div className="flex justify-end gap-8 text-gray-500"><span>Round Off</span><span className="w-28 text-right">{roundOff > 0 ? '+' : ''}{roundOff.toFixed(2)}</span></div>
              )}
              <div className="flex justify-end gap-8 font-bold text-gray-800 border-t pt-2 text-base">
                <span>Grand Total</span><span className="w-28 text-right">{fmtINR(grandTotal)}</span>
              </div>
              <div className="flex justify-end gap-8 text-gray-500 pt-1"><span>Total Weight</span><span className="w-28 text-right">{fmtKg(totalKg)} kg</span></div>
            </div>
          </div>

          {stockAlerts.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle size={16} className="text-amber-600" />
                <span className="font-semibold text-amber-700 text-sm">Stock Warnings</span>
              </div>
              {stockAlerts.map((a, i) => (
                <div key={i} className="text-sm text-amber-800 ml-6">⚠ {a.label} – Available: {a.available}, Required: {a.required}</div>
              ))}
            </div>
          )}

          {/* Adjustments */}
          <div className={`${card} p-5 space-y-5`}>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Discount <span className="text-xs text-gray-400">(optional)</span></label>
              <div className="flex items-center gap-3">
                <div className="flex rounded-lg border border-gray-300 overflow-hidden">
                  {(['flat', 'percent'] as const).map(t => (
                    <button
                      key={t} type="button"
                      onClick={() => setDiscount(t, discountValue)}
                      className={`px-3 py-1.5 text-sm font-medium ${(discountType ?? 'flat') === t ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                    >{t === 'flat' ? '₹ Flat' : '% Percent'}</button>
                  ))}
                </div>
                <input
                  type="number" min="0"
                  step={discountType === 'percent' ? '0.01' : '1'}
                  max={discountType === 'percent' ? 100 : undefined}
                  placeholder={discountType === 'percent' ? 'e.g. 5' : 'e.g. 500'}
                  value={discountValue || ''}
                  onChange={e => setDiscount(discountType ?? 'flat', parseFloat(e.target.value) || 0)}
                  className="w-32 border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
                />
                {discountValue > 0 && (
                  <button type="button" onClick={() => setDiscount(null, 0)} className="text-xs text-red-400 hover:text-red-600">Clear</button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium text-gray-700">Transport <span className="text-xs text-gray-400">(optional)</span></label>
                <div className="relative mt-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">₹</span>
                  <input
                    type="number" min="0" step="1" placeholder="0"
                    value={transportInput}
                    onChange={e => { setTransportInput(e.target.value); setCharges(parseFloat(e.target.value) || 0, loadingCharges); }}
                    className="w-full border border-gray-300 rounded-lg pl-7 pr-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
                  />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium text-gray-700">Loading / Unloading <span className="text-xs text-gray-400">(optional)</span></label>
                <div className="relative mt-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">₹</span>
                  <input
                    type="number" min="0" step="1" placeholder="0"
                    value={loadingInput}
                    onChange={e => { setLoadingInput(e.target.value); setCharges(transportCharges, parseFloat(e.target.value) || 0); }}
                    className="w-full border border-gray-300 rounded-lg pl-7 pr-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Sale Date <span className="text-xs text-gray-400">(= Invoice Date)</span></label>
              <input
                type="text" placeholder="DD/MM/YYYY" maxLength={10}
                value={saleDateDisplay}
                onChange={e => {
                  // Auto-insert '/' after DD and MM while typing forward
                  let raw = e.target.value.replace(/[^\d/]/g, '');
                  const typingForward = raw.length > saleDateDisplay.length;
                  if (typingForward && (/^\d{2}$/.test(raw) || /^\d{2}\/\d{2}$/.test(raw))) raw += '/';
                  setSaleDateDisplay(raw);
                }}
                className={`border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 w-36 ${saleDate.error && saleDateDisplay.length >= 10 ? 'border-red-400' : 'border-gray-300'}`}
              />
              {saleDate.error && saleDateDisplay.length >= 10 && <p className="text-xs text-red-500 mt-1">{saleDate.error}</p>}
            </div>
          </div>

          <div className="flex gap-3">
            <button onClick={() => setStep(3)} className={btnBack}>← Quantities</button>
            <button disabled={!saleDate.iso || cart.length === 0} onClick={() => setStep(5)} className={`${btnPrimary} flex-1`}>
              Looks good — Next: Submit →
            </button>
          </div>
        </div>
      )}

      {/* ─── Step 5: Submit & print ─── */}
      {step === 5 && !generated && selectedCustomer && (
        <div className="max-w-xl">
          <div className={`${card} p-6 space-y-4`}>
            <h2 className="font-semibold text-gray-700">Step 5 · Submit {isProforma ? 'Proforma' : 'Invoice'}</h2>
            <div className="grid grid-cols-2 gap-y-2 text-sm">
              <span className="text-gray-500">Customer</span><span className="font-semibold text-right">{selectedCustomer.firmName || selectedCustomer.name}</span>
              <span className="text-gray-500">Date</span><span className="text-right">{saleDateDisplay}</span>
              <span className="text-gray-500">Items</span><span className="text-right">{lines.length} products · {totalUnits} units · {fmtKg(totalKg)} kg</span>
              <span className="text-gray-500">GST</span><span className="text-right">{gstEnabled ? (inter ? 'IGST' : 'CGST + SGST') : 'Not applied'}</span>
            </div>
            <div className="flex items-center justify-between border-t pt-4">
              <span className="text-gray-600 font-medium">Grand Total</span>
              <span className="text-2xl font-extrabold text-gray-900">{fmtINR(grandTotal)}</span>
            </div>
            {!isProforma && <p className="text-xs text-gray-400">Submitting saves the invoice and deducts ready stock. You can print it on the next screen.</p>}
            <div className="flex gap-3">
              <button onClick={() => setStep(4)} className={btnBack}>← Review</button>
              <button
                onClick={handleSubmit}
                disabled={!saleDate.iso || cart.length === 0}
                className={`flex-1 flex items-center justify-center gap-2 disabled:opacity-40 text-white py-2.5 rounded-lg font-semibold ${isProforma ? 'bg-amber-600 hover:bg-amber-700' : 'bg-green-600 hover:bg-green-700'}`}
              >
                <CheckCircle2 size={18} /> {isProforma ? 'Generate Proforma' : 'Submit Invoice'}
              </button>
            </div>
          </div>
        </div>
      )}

      {generated && businessProfile && (
        <div className="max-w-xl">
          <div className={`${card} p-6 space-y-5`}>
            <div className="flex items-center gap-3">
              <CheckCircle2 size={32} className="text-green-500" />
              <div>
                <div className="font-bold text-gray-800 text-lg">{isProforma ? 'Proforma' : 'Invoice'} {generated.invoiceNo} created</div>
                <div className="text-sm text-gray-500">
                  {generated.customerSnapshot.firmName || generated.customerSnapshot.name} · {fmtINR(generated.grandTotal)} · {generated.invoiceDate}
                </div>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Print</div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: '80mm Original', cls: 'bg-indigo-600 hover:bg-indigo-700', onClick: () => printThermal(buildThermalText(generated, businessProfile), generated.invoiceNo) },
                  { label: '80mm Copy', cls: 'bg-gray-600 hover:bg-gray-700', onClick: () => printThermal(buildCustomerCopyText(generated, businessProfile), `${generated.invoiceNo} – Customer Copy`) },
                  { label: 'A4 Original', cls: 'bg-emerald-600 hover:bg-emerald-700', onClick: () => printHtml(buildA4Html(generated, businessProfile, undefined, logoUrl)) },
                  { label: 'A4 Copy', cls: 'bg-teal-600 hover:bg-teal-700', onClick: () => printHtml(buildA4Html(generated, businessProfile, 'CUSTOMER COPY', logoUrl)) },
                  { label: 'A4 Half (2-up)', cls: 'bg-violet-600 hover:bg-violet-700', onClick: () => printHtml(buildA4HalfHtml(generated, businessProfile, logoUrl)) },
                ].map(b => (
                  <button key={b.label} onClick={b.onClick} className={`${b.cls} text-white px-4 py-2.5 rounded-lg text-sm font-medium flex items-center justify-center gap-2`}>
                    <Printer size={14} /> {b.label}
                  </button>
                ))}
                {!isProforma && (
                  <button onClick={() => setEwbOpen(true)} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2.5 rounded-lg text-sm font-medium flex items-center justify-center gap-2">
                    <Truck size={14} /> E-Way Bill JSON
                  </button>
                )}
              </div>
            </div>

            <div className="flex gap-3 border-t pt-4">
              <button onClick={() => navigate('invoice-view', { invoiceId: generated.id })} className={`${btnBack} flex items-center gap-2`}>
                <FileText size={14} /> View {isProforma ? 'Proforma' : 'Invoice'}
              </button>
              <button onClick={startAnother} className={`${btnPrimary} flex-1 flex items-center justify-center gap-2`}>
                <Plus size={16} /> {isProforma ? 'New Proforma' : 'New Order'}
              </button>
            </div>
          </div>

          {ewbOpen && (
            <EwayBillModal open onClose={() => setEwbOpen(false)} invoice={generated} businessProfile={businessProfile} />
          )}
        </div>
      )}
    </Layout>
  );
}
