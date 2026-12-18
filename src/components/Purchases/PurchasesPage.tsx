import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Pencil, Loader2, ShoppingBag, X } from 'lucide-react';
import { useStore } from '../../store/useStore';
import Layout from '../Layout/Layout';
import Modal from '../common/Modal';
import { fmtINR } from '../../utils/format';
import { INDIAN_STATES } from '../../data/products';
import { periodRange } from '../../utils/gstReturn';
import {
  PURCHASE_GST_RATES, PURCHASE_UNITS, computePurchaseBill, validatePurchaseBill, stateFromGstin, purchaseItc,
  type PurchaseDraft,
} from '../../utils/purchase';
import type { PurchaseBill } from '../../types';
import GstinVerify from '../common/GstinVerify';
import * as realDb from '../../lib/db';
import * as demoDb from '../../lib/db.demo';

const db = import.meta.env.VITE_DEMO_MODE === 'true' ? demoDb : realDb;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const isoToDdmm = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
const ddmmToIso = (d: string) => (d ? d.split('/').reverse().join('-') : '');
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface ItemRow { description: string; hsnCode: string; quantity: string; unit: string; taxableValue: string; gstRate: number }
const emptyRow = (): ItemRow => ({ description: '', hsnCode: '', quantity: '', unit: 'KGS', taxableValue: '', gstRate: 5 });

interface FormState {
  id: string; supplierName: string; supplierGstin: string; supplierState: string;
  billNo: string; billDate: string /* yyyy-mm-dd */; items: ItemRow[]; otherCharges: string; itcEligible: boolean; notes: string;
}

function blankForm(state: string): FormState {
  return {
    id: crypto.randomUUID(), supplierName: '', supplierGstin: '', supplierState: state,
    billNo: '', billDate: todayIso(), items: [emptyRow()], otherCharges: '', itcEligible: true, notes: '',
  };
}

function formFromBill(b: PurchaseBill): FormState {
  return {
    id: b.id, supplierName: b.supplierName, supplierGstin: b.supplierGstin ?? '', supplierState: b.supplierState,
    billNo: b.billNo, billDate: ddmmToIso(b.billDate), otherCharges: b.otherCharges ? String(b.otherCharges) : '',
    itcEligible: b.itcEligible, notes: b.notes ?? '',
    items: b.items.map(i => ({ description: i.description, hsnCode: i.hsnCode, quantity: i.quantity ? String(i.quantity) : '', unit: i.unit, taxableValue: String(i.taxableValue), gstRate: i.gstRate })),
  };
}

const toDraft = (f: FormState): PurchaseDraft => ({
  id: f.id, supplierName: f.supplierName, supplierGstin: f.supplierGstin, supplierState: f.supplierState,
  billNo: f.billNo, billDate: isoToDdmm(f.billDate), otherCharges: parseFloat(f.otherCharges) || 0,
  itcEligible: f.itcEligible, notes: f.notes,
  items: f.items.map(i => ({ description: i.description, hsnCode: i.hsnCode, quantity: parseFloat(i.quantity) || 0, unit: i.unit, taxableValue: parseFloat(i.taxableValue) || 0, gstRate: i.gstRate })),
});

export default function PurchasesPage() {
  const { orgId, businessProfile, showDialog } = useStore();
  const now = new Date();
  const [{ month, year }, setPeriod] = useState({ month: now.getMonth() + 1, year: now.getFullYear() });
  const [bills, setBills] = useState<PurchaseBill[] | null>(null);
  const [reload, setReload] = useState(0);
  const [form, setForm] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // Suppliers seen this session, for quick re-entry.
  const [knownSuppliers, setKnownSuppliers] = useState<Record<string, { gstin?: string; state: string }>>({});

  const businessState = businessProfile?.state ?? '';

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    setBills(null);
    const { from, to } = periodRange(month, year);
    db.loadPurchaseBillsInRange(orgId, from, to)
      .then(rows => {
        if (cancelled) return;
        setBills(rows);
        setKnownSuppliers(prev => {
          const next = { ...prev };
          rows.forEach(b => { next[b.supplierName] = { gstin: b.supplierGstin, state: b.supplierState }; });
          return next;
        });
      })
      .catch(e => { if (!cancelled) { setBills([]); showDialog({ title: 'Could not load purchases', variant: 'error', message: String(e?.message ?? e) }); } });
    return () => { cancelled = true; };
  }, [orgId, month, year, reload, showDialog]);

  const preview = useMemo(() => (form ? computePurchaseBill(toDraft(form), businessState) : null), [form, businessState]);
  const itc = useMemo(() => purchaseItc(bills ?? []), [bills]);

  const setF = (patch: Partial<FormState>) => setForm(f => (f ? { ...f, ...patch } : f));
  const setItem = (idx: number, patch: Partial<ItemRow>) =>
    setForm(f => (f ? { ...f, items: f.items.map((r, i) => (i === idx ? { ...r, ...patch } : r)) } : f));

  const onSupplierName = (name: string) => {
    const known = knownSuppliers[name];
    setF(known ? { supplierName: name, supplierGstin: known.gstin ?? '', supplierState: known.state } : { supplierName: name });
  };
  const onGstin = (v: string) => {
    const g = v.toUpperCase().replace(/\s/g, '');
    const st = g.length >= 2 ? stateFromGstin(g.padEnd(15, '0')) : undefined;
    setF(st ? { supplierGstin: g, supplierState: st } : { supplierGstin: g });
  };

  const handleSave = async () => {
    if (!preview || !orgId) return;
    const errs = validatePurchaseBill(preview);
    const dup = (bills ?? []).find(b => b.id !== preview.id && b.billNo.toLowerCase() === preview.billNo.toLowerCase()
      && (b.supplierGstin || b.supplierName).toLowerCase() === (preview.supplierGstin || preview.supplierName).toLowerCase());
    if (dup) errs.push(`Bill ${preview.billNo} from this supplier is already entered (${dup.billDate}).`);
    setErrors(errs);
    if (errs.length) return;
    setSaving(true);
    try {
      await db.savePurchaseBill(orgId, preview);
      setForm(null);
      const [, mm, yyyy] = preview.billDate.split('/').map(Number);
      if (mm !== month || yyyy !== year) setPeriod({ month: mm, year: yyyy });
      else setReload(n => n + 1);
    } catch (e) {
      setErrors([`Could not save: ${String((e as Error)?.message ?? e)}`]);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!orgId) return;
    try {
      await db.deletePurchaseBill(orgId, id);
      setConfirmDelete(null);
      setReload(n => n + 1);
    } catch (e) {
      showDialog({ title: 'Could not delete', variant: 'error', message: String((e as Error)?.message ?? e) });
    }
  };

  const years = [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()];
  const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400';
  const label = 'block text-xs font-medium text-gray-600 mb-1';
  const th = 'px-3 py-2 text-xs font-medium text-gray-500 uppercase';
  const totalTax = (b: PurchaseBill) => b.cgstTotal + b.sgstTotal + b.igstTotal;

  return (
    <Layout
      title="Purchases"
      actions={
        <button onClick={() => { setErrors([]); setForm(blankForm(businessState)); }}
          className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded-lg text-sm font-medium">
          <Plus size={14} /> Add Purchase Bill
        </button>
      }
    >
      <div className="max-w-5xl space-y-4">
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 flex items-center gap-3 flex-wrap">
          <span className="text-sm font-medium text-gray-700">Month</span>
          <select value={month} onChange={e => setPeriod({ month: Number(e.target.value), year })} className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm">
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select value={year} onChange={e => setPeriod({ month, year: Number(e.target.value) })} className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm">
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <div className="ml-auto flex gap-6 text-sm">
            <div><span className="text-gray-500">Bills </span><b>{bills?.length ?? '—'}</b></div>
            <div><span className="text-gray-500">Purchases </span><b>{fmtINR((bills ?? []).reduce((a, b) => a + b.totalAmount, 0))}</b></div>
            <div><span className="text-gray-500">ITC available </span><b className="text-green-700">{fmtINR(itc.eligible.iamt + itc.eligible.camt + itc.eligible.samt, true)}</b></div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {bills === null ? (
            <div className="flex items-center justify-center py-12 text-gray-400 gap-2"><Loader2 size={18} className="animate-spin" /> Loading…</div>
          ) : bills.length === 0 ? (
            <div className="py-12 text-center text-gray-400 text-sm">
              <ShoppingBag size={28} className="mx-auto mb-2 text-gray-300" />
              No purchase bills in {MONTHS[month - 1]} {year}.
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b">
                <tr>
                  {['Date', 'Supplier', 'Bill No.', 'Taxable', 'GST', 'Total', 'ITC', ''].map((h, i) => (
                    <th key={h + i} className={`${th} ${i < 3 ? 'text-left' : 'text-right'}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {bills.map(b => (
                  <tr key={b.id} className="hover:bg-gray-50">
                    <td className="px-3 py-2 text-gray-600">{b.billDate}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-gray-800">{b.supplierName}</div>
                      <div className="text-xs text-gray-400">{b.supplierGstin ?? 'Unregistered'} · {b.supplierState}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{b.billNo}</td>
                    <td className="px-3 py-2 text-right">{fmtINR(b.taxableTotal, true)}</td>
                    <td className="px-3 py-2 text-right">{fmtINR(totalTax(b), true)}</td>
                    <td className="px-3 py-2 text-right font-semibold">{fmtINR(b.totalAmount)}</td>
                    <td className="px-3 py-2 text-right">
                      {totalTax(b) === 0 ? <span className="text-xs text-gray-400">—</span>
                        : b.itcEligible && b.supplierGstin ? <span className="text-xs font-semibold text-green-700 bg-green-50 px-1.5 py-0.5 rounded">Claim</span>
                        : <span className="text-xs font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">No</span>}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {confirmDelete === b.id ? (
                        <>
                          <button onClick={() => handleDelete(b.id)} className="text-xs bg-red-600 text-white px-2 py-1 rounded mr-1">Delete</button>
                          <button onClick={() => setConfirmDelete(null)} className="text-xs text-gray-500 px-1"><X size={12} /></button>
                        </>
                      ) : (
                        <>
                          <button title="Edit" onClick={() => { setErrors([]); setForm(formFromBill(b)); }} className="text-gray-400 hover:text-indigo-600 p-1"><Pencil size={14} /></button>
                          <button title="Delete" onClick={() => setConfirmDelete(b.id)} className="text-gray-400 hover:text-red-600 p-1"><Trash2 size={14} /></button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <p className="text-xs text-gray-500">
          GST on bills marked <b>Claim</b> is input tax credit in GSTR-3B Table 4 (GST Returns page). Check it against your GSTR-2B on the portal —
          you can only claim what your supplier has reported.
        </p>
      </div>

      {form && preview && (
        <Modal open wide onClose={() => setForm(null)} title={(bills ?? []).some(b => b.id === form.id) ? 'Edit Purchase Bill' : 'Add Purchase Bill'}>
          <div className="space-y-4">
            <datalist id="purchase-suppliers">{Object.keys(knownSuppliers).map(n => <option key={n} value={n} />)}</datalist>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className={label}>Supplier Name *</label>
                <input list="purchase-suppliers" value={form.supplierName} onChange={e => onSupplierName(e.target.value)} placeholder="e.g. Sharma Wheat Traders" className={input} />
              </div>
              <div>
                <label className={label}>Supplier GSTIN</label>
                <input value={form.supplierGstin} onChange={e => onGstin(e.target.value)} maxLength={15} placeholder="Blank if unregistered" className={`${input} font-mono uppercase placeholder:normal-case placeholder:font-sans`} />
              </div>
              {form.supplierGstin && (
                <div className="col-span-3 -mt-1">
                  <GstinVerify gstin={form.supplierGstin} state={form.supplierState} onUseState={st => setF({ supplierState: st })} />
                </div>
              )}
              <div>
                <label className={label}>Supplier State *</label>
                <select value={form.supplierState} onChange={e => setF({ supplierState: e.target.value })} className={input}>
                  <option value="">Select</option>
                  {INDIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className={label}>Bill No. *</label>
                <input value={form.billNo} onChange={e => setF({ billNo: e.target.value })} className={input} />
              </div>
              <div>
                <label className={label}>Bill Date *</label>
                <input type="date" value={form.billDate} max={todayIso()} onChange={e => setF({ billDate: e.target.value })} className={input} />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm font-semibold text-gray-700">Items</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${preview.isInterState ? 'bg-orange-100 text-orange-700' : 'bg-green-100 text-green-700'}`}>
                  {preview.isInterState ? 'IGST (other state)' : 'CGST + SGST (same state)'}
                </span>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-gray-500">
                    <th className="text-left font-medium pb-1">Description *</th>
                    <th className="text-left font-medium pb-1 w-24">HSN</th>
                    <th className="text-left font-medium pb-1 w-20">Qty</th>
                    <th className="text-left font-medium pb-1 w-20">Unit</th>
                    <th className="text-left font-medium pb-1 w-28">Amount (before GST) *</th>
                    <th className="text-left font-medium pb-1 w-20">GST %</th>
                    <th className="text-right font-medium pb-1 w-24">GST ₹</th>
                    <th className="w-6" />
                  </tr>
                </thead>
                <tbody>
                  {form.items.map((row, idx) => {
                    const calc = preview.items[idx];
                    return (
                      <tr key={idx}>
                        <td className="pr-1 py-1"><input value={row.description} onChange={e => setItem(idx, { description: e.target.value })} placeholder="e.g. Wheat" className={input} /></td>
                        <td className="pr-1 py-1"><input value={row.hsnCode} onChange={e => setItem(idx, { hsnCode: e.target.value })} placeholder="1001" className={input} /></td>
                        <td className="pr-1 py-1"><input type="number" min="0" value={row.quantity} onChange={e => setItem(idx, { quantity: e.target.value })} className={input} /></td>
                        <td className="pr-1 py-1">
                          <select value={row.unit} onChange={e => setItem(idx, { unit: e.target.value })} className={input}>
                            {PURCHASE_UNITS.map(u => <option key={u}>{u}</option>)}
                          </select>
                        </td>
                        <td className="pr-1 py-1"><input type="number" min="0" step="0.01" value={row.taxableValue} onChange={e => setItem(idx, { taxableValue: e.target.value })} className={`${input} text-right`} /></td>
                        <td className="pr-1 py-1">
                          <select value={row.gstRate} onChange={e => setItem(idx, { gstRate: Number(e.target.value) })} className={input}>
                            {PURCHASE_GST_RATES.map(r => <option key={r} value={r}>{r}%</option>)}
                          </select>
                        </td>
                        <td className="py-1 text-right text-gray-600">{calc ? fmtINR(calc.cgst + calc.sgst + calc.igst, true) : '—'}</td>
                        <td className="py-1 text-right">
                          {form.items.length > 1 && (
                            <button onClick={() => setF({ items: form.items.filter((_, i) => i !== idx) })} className="text-gray-400 hover:text-red-600"><Trash2 size={14} /></button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button onClick={() => setF({ items: [...form.items, emptyRow()] })} className="mt-1 text-sm text-indigo-600 hover:underline flex items-center gap-1"><Plus size={13} /> Add item</button>
            </div>

            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-3">
                <div>
                  <label className={label}>Other charges without GST (freight, etc.)</label>
                  <input type="number" min="0" value={form.otherCharges} onChange={e => setF({ otherCharges: e.target.value })} placeholder="0" className={input} />
                </div>
                <div>
                  <label className={label}>Notes</label>
                  <input value={form.notes} onChange={e => setF({ notes: e.target.value })} placeholder="Optional" className={input} />
                </div>
                <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
                  <input type="checkbox" checked={form.itcEligible} onChange={e => setF({ itcEligible: e.target.checked })} className="mt-0.5" />
                  <span>Claim ITC on this bill<br /><span className="text-xs text-gray-400">Untick for blocked credit (food, personal use, vehicles…)</span></span>
                </label>
              </div>
              <div className="text-sm space-y-1 bg-gray-50 rounded-lg p-3 self-start">
                <div className="flex justify-between"><span className="text-gray-500">Taxable value</span><span>{fmtINR(preview.taxableTotal, true)}</span></div>
                {preview.isInterState
                  ? <div className="flex justify-between"><span className="text-gray-500">IGST</span><span>{fmtINR(preview.igstTotal, true)}</span></div>
                  : <>
                      <div className="flex justify-between"><span className="text-gray-500">CGST</span><span>{fmtINR(preview.cgstTotal, true)}</span></div>
                      <div className="flex justify-between"><span className="text-gray-500">SGST</span><span>{fmtINR(preview.sgstTotal, true)}</span></div>
                    </>}
                {preview.otherCharges > 0 && <div className="flex justify-between"><span className="text-gray-500">Other charges</span><span>{fmtINR(preview.otherCharges, true)}</span></div>}
                {preview.roundOff !== 0 && <div className="flex justify-between"><span className="text-gray-500">Round off</span><span>{preview.roundOff > 0 ? '+' : ''}{preview.roundOff.toFixed(2)}</span></div>}
                <div className="flex justify-between font-bold text-gray-800 border-t pt-1 text-base"><span>Bill total</span><span>{fmtINR(preview.totalAmount)}</span></div>
                <div className="text-xs text-gray-400 pt-1">Check this matches the total printed on the supplier's bill.</div>
              </div>
            </div>

            {errors.length > 0 && (
              <ul className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-3 list-disc pl-6 space-y-0.5">
                {errors.map(e => <li key={e}>{e}</li>)}
              </ul>
            )}

            <div className="flex justify-end gap-2">
              <button onClick={() => setForm(null)} className="border border-gray-300 px-4 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
              <button onClick={handleSave} disabled={saving} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-5 py-2 rounded-lg text-sm font-semibold">
                {saving ? 'Saving…' : 'Save Bill'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Layout>
  );
}
