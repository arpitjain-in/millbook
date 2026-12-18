import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, ExternalLink, FileJson, Info, Loader2, XCircle } from 'lucide-react';
import { useStore } from '../../store/useStore';
import Layout from '../Layout/Layout';
import { fmtINR } from '../../utils/format';
import { buildGstReturn, hsnCsv, periodRange } from '../../utils/gstReturn';
import type { Invoice, PurchaseBill } from '../../types';
import * as realDb from '../../lib/db';
import * as demoDb from '../../lib/db.demo';

const db = import.meta.env.VITE_DEMO_MODE === 'true' ? demoDb : realDb;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Default to last month — returns are filed for the month just ended. */
function lastMonth() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return { month: d.getMonth() + 1, year: d.getFullYear() };
}

export default function GstReturnPage() {
  const { orgId, businessProfile, navigate } = useStore();
  const [{ month, year }, setPeriod] = useState(lastMonth);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [purchases, setPurchases] = useState<PurchaseBill[]>([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'gstr1' | 'gstr3b'>('gstr1');

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    setInvoices(null);
    setError('');
    const { from, to } = periodRange(month, year);
    Promise.all([db.loadInvoicesInRange(orgId, from, to), db.loadPurchaseBillsInRange(orgId, from, to)])
      .then(([inv, pur]) => { if (!cancelled) { setPurchases(pur); setInvoices(inv); } })
      .catch(e => { if (!cancelled) { setError(String(e?.message ?? e)); setPurchases([]); setInvoices([]); } });
    return () => { cancelled = true; };
  }, [orgId, month, year]);

  const ret = useMemo(
    () => (invoices && businessProfile ? buildGstReturn(invoices, businessProfile, month, year, purchases) : null),
    [invoices, purchases, businessProfile, month, year],
  );

  const now = new Date();
  const years = [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()];
  const gstin = ret?.gstr1.gstin as string | undefined;
  const hasError = ret?.warnings.some(w => w.level === 'error');

  const card = 'bg-white rounded-xl shadow-sm border border-gray-100';
  const th = 'px-3 py-2 text-xs font-medium text-gray-500 uppercase';
  const td = 'px-3 py-2';

  return (
    <Layout title="GST Returns">
      <div className="max-w-5xl space-y-4">
        {/* Period */}
        <div className={`${card} p-4 flex items-center gap-3 flex-wrap`}>
          <span className="text-sm font-medium text-gray-700">Return period</span>
          <select value={month} onChange={e => setPeriod({ month: Number(e.target.value), year })}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400">
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select value={year} onChange={e => setPeriod({ month, year: Number(e.target.value) })}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400">
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          {ret && (
            <span className="text-xs text-gray-500 ml-auto">
              {ret.counts.reported} invoice(s) reported
              {ret.counts.cancelled > 0 && ` · ${ret.counts.cancelled} cancelled`}
              {gstin && ` · GSTIN ${gstin}`}
            </span>
          )}
        </div>

        {!ret ? (
          <div className="flex items-center justify-center py-16 text-gray-400 gap-2">
            <Loader2 size={20} className="animate-spin" /> Loading invoices…
          </div>
        ) : (
          <>
            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">Could not load invoices: {error}</div>
            )}

            {ret.warnings.length > 0 && (
              <div className="space-y-2">
                {ret.warnings.map(w => (
                  <div key={w.message} className={`flex items-start gap-2 rounded-lg p-3 text-sm border ${
                    w.level === 'error' ? 'bg-red-50 border-red-200 text-red-700'
                      : w.level === 'warning' ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-blue-50 border-blue-200 text-blue-800'}`}>
                    {w.level === 'error' ? <XCircle size={16} className="shrink-0 mt-0.5" /> : w.level === 'warning' ? <AlertTriangle size={16} className="shrink-0 mt-0.5" /> : <Info size={16} className="shrink-0 mt-0.5" />}
                    {w.message}
                  </div>
                ))}
              </div>
            )}

            {/* Tabs */}
            <div className="flex gap-2">
              {(['gstr1', 'gstr3b'] as const).map(t => (
                <button key={t} onClick={() => setTab(t)}
                  className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === t ? 'bg-indigo-600 text-white' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                  {t === 'gstr1' ? 'GSTR-1 (Sales details)' : 'GSTR-3B (Summary & tax)'}
                </button>
              ))}
            </div>

            {tab === 'gstr1' && (
              <>
                <div className={`${card} overflow-hidden`}>
                  <div className="px-4 py-3 border-b flex items-center justify-between">
                    <h2 className="font-semibold text-gray-700">GSTR-1 · {MONTHS[month - 1]} {year}</h2>
                    <div className="flex gap-2">
                      <button
                        disabled={ret.hsnRows.length === 0}
                        onClick={() => download(`HSN_${ret.fp}.csv`, hsnCsv(ret.hsnRows), 'text/csv')}
                        className="flex items-center gap-1.5 border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-40 px-3 py-1.5 rounded-lg text-sm">
                        <Download size={14} /> HSN CSV
                      </button>
                      <button
                        disabled={hasError}
                        title={hasError ? 'Fix the errors above first' : undefined}
                        onClick={() => download(`GSTR1_${gstin}_${ret.fp}.json`, JSON.stringify(ret.gstr1, null, 2), 'application/json')}
                        className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white px-3 py-1.5 rounded-lg text-sm font-medium">
                        <FileJson size={14} /> Download GSTR-1 JSON
                      </button>
                    </div>
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b">
                      <tr>
                        <th className={`${th} text-left`}>Table</th>
                        <th className={`${th} text-right`}>Invoices / Rows</th>
                        <th className={`${th} text-right`}>Taxable Value</th>
                        <th className={`${th} text-right`}>GST</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      <tr><td className={td}>4A · B2B (customers with GSTIN)</td><td className={`${td} text-right`}>{ret.b2b.invoices}</td><td className={`${td} text-right`}>{fmtINR(ret.b2b.txval, true)}</td><td className={`${td} text-right`}>{fmtINR(ret.b2b.tax, true)}</td></tr>
                      <tr><td className={td}>5 · B2C Large (other state, above ₹1 lakh)</td><td className={`${td} text-right`}>{ret.b2cl.invoices}</td><td className={`${td} text-right`}>{fmtINR(ret.b2cl.txval, true)}</td><td className={`${td} text-right`}>{fmtINR(ret.b2cl.tax, true)}</td></tr>
                      <tr><td className={td}>7 · B2C Small (all other unregistered sales)</td><td className={`${td} text-right`}>{ret.b2cs.rows} rows</td><td className={`${td} text-right`}>{fmtINR(ret.b2cs.txval, true)}</td><td className={`${td} text-right`}>{fmtINR(ret.b2cs.tax, true)}</td></tr>
                      <tr><td className={td}>8 · Nil-rated (no GST charged)</td><td className={`${td} text-right`}>—</td><td className={`${td} text-right`}>{fmtINR(ret.nil.txval, true)}</td><td className={`${td} text-right`}>—</td></tr>
                    </tbody>
                  </table>
                </div>

                <div className={`${card} overflow-hidden`}>
                  <div className="px-4 py-3 border-b"><h3 className="font-semibold text-gray-700 text-sm">12 · HSN Summary <span className="text-gray-400 font-normal">(quantity in kg)</span></h3></div>
                  {ret.hsnRows.length === 0 ? <div className="p-4 text-sm text-gray-400">No sales in this period.</div> : (
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50 border-b">
                        <tr>{['Type', 'HSN', 'Description', 'Qty (kg)', 'Rate', 'Taxable', 'IGST', 'CGST', 'SGST'].map(h => <th key={h} className={`${th} ${['Type', 'HSN', 'Description'].includes(h) ? 'text-left' : 'text-right'}`}>{h}</th>)}</tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {ret.hsnRows.map(r => (
                          <tr key={`${r.b2b}-${r.hsn_sc}-${r.rt}`}>
                            <td className={td}><span className={`text-xs font-semibold px-1.5 py-0.5 rounded ${r.b2b ? 'bg-indigo-50 text-indigo-700' : 'bg-gray-100 text-gray-600'}`}>{r.b2b ? 'B2B' : 'B2C'}</span></td>
                            <td className={`${td} font-mono`}>{r.hsn_sc}</td>
                            <td className={td}>{r.desc}</td>
                            <td className={`${td} text-right`}>{r.qty}</td>
                            <td className={`${td} text-right`}>{r.rt}%</td>
                            <td className={`${td} text-right`}>{fmtINR(r.txval, true)}</td>
                            <td className={`${td} text-right`}>{fmtINR(r.iamt, true)}</td>
                            <td className={`${td} text-right`}>{fmtINR(r.camt, true)}</td>
                            <td className={`${td} text-right`}>{fmtINR(r.samt, true)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className={`${card} overflow-hidden`}>
                  <div className="px-4 py-3 border-b"><h3 className="font-semibold text-gray-700 text-sm">13 · Documents Issued</h3></div>
                  {ret.docs.length === 0 ? <div className="p-4 text-sm text-gray-400">No invoices issued in this period.</div> : (
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50 border-b">
                        <tr>{['From', 'To', 'Total', 'Cancelled', 'Net Issued'].map(h => <th key={h} className={`${th} ${['From', 'To'].includes(h) ? 'text-left' : 'text-right'}`}>{h}</th>)}</tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {ret.docs.map(d => (
                          <tr key={d.series}>
                            <td className={`${td} font-mono`}>{d.from}</td>
                            <td className={`${td} font-mono`}>{d.to}</td>
                            <td className={`${td} text-right`}>{d.total}</td>
                            <td className={`${td} text-right`}>{d.cancelled}</td>
                            <td className={`${td} text-right font-semibold`}>{d.total - d.cancelled}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-1">
                  <div className="font-semibold text-gray-600">How to file GSTR-1</div>
                  <div>1. Open <a href="https://www.gst.gov.in" target="_blank" rel="noreferrer" className="text-indigo-600 inline-flex items-center gap-0.5">gst.gov.in <ExternalLink size={10} /></a> → Returns Dashboard → pick the period → GSTR-1 → Prepare Offline.</div>
                  <div>2. Upload the downloaded JSON file, wait for it to process, then check the summary against the table above.</div>
                  <div>3. Generate the summary, then file with DSC or EVC.</div>
                </div>
              </>
            )}

            {tab === 'gstr3b' && (
              <>
                <div className={`${card} overflow-hidden`}>
                  <div className="px-4 py-3 border-b flex items-center justify-between">
                    <h2 className="font-semibold text-gray-700">GSTR-3B · {MONTHS[month - 1]} {year}</h2>
                    <button
                      disabled={hasError}
                      title={hasError ? 'Fix the errors above first' : undefined}
                      onClick={() => download(`GSTR3B_${gstin}_${ret.fp}.json`, JSON.stringify(ret.gstr3b, null, 2), 'application/json')}
                      className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white px-3 py-1.5 rounded-lg text-sm font-medium">
                      <FileJson size={14} /> Download GSTR-3B JSON
                    </button>
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b">
                      <tr>{['Table 3.1 — Outward supplies', 'Taxable Value', 'IGST', 'CGST', 'SGST'].map((h, i) => <th key={h} className={`${th} ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      <tr>
                        <td className={td}>(a) Taxable supplies</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.outward.txval, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.outward.iamt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.outward.camt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.outward.samt, true)}</td>
                      </tr>
                      <tr>
                        <td className={td}>(c) Nil-rated / exempt</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.nil.txval, true)}</td>
                        <td className={`${td} text-right text-gray-300`}>—</td><td className={`${td} text-right text-gray-300`}>—</td><td className={`${td} text-right text-gray-300`}>—</td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="border-t px-4 py-3 flex justify-end gap-8 text-sm font-bold text-gray-800">
                    <span>Total output GST</span>
                    <span>{fmtINR(ret.outward.iamt + ret.outward.camt + ret.outward.samt, true)}</span>
                  </div>
                </div>

                <div className={`${card} overflow-hidden`}>
                  <div className="px-4 py-3 border-b flex items-center justify-between">
                    <h3 className="font-semibold text-gray-700 text-sm">Table 4 · Input Tax Credit (from purchase bills)</h3>
                    <button onClick={() => navigate('purchases')} className="text-xs text-indigo-600 hover:underline">Open Purchases →</button>
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b">
                      <tr>{['', 'IGST', 'CGST', 'SGST', 'Total'].map((h, i) => <th key={h + i} className={`${th} ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      <tr>
                        <td className={td}>4A(5) ITC available <span className="text-xs text-gray-400">({ret.itc.bills} bill{ret.itc.bills === 1 ? '' : 's'})</span></td>
                        <td className={`${td} text-right`}>{fmtINR(ret.itc.eligible.iamt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.itc.eligible.camt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.itc.eligible.samt, true)}</td>
                        <td className={`${td} text-right font-semibold text-green-700`}>{fmtINR(ret.itc.eligible.iamt + ret.itc.eligible.camt + ret.itc.eligible.samt, true)}</td>
                      </tr>
                      {(ret.itc.ineligible.iamt + ret.itc.ineligible.camt + ret.itc.ineligible.samt) > 0 && (
                        <tr className="text-gray-500">
                          <td className={td}>4D Not claimed (blocked)</td>
                          <td className={`${td} text-right`}>{fmtINR(ret.itc.ineligible.iamt, true)}</td>
                          <td className={`${td} text-right`}>{fmtINR(ret.itc.ineligible.camt, true)}</td>
                          <td className={`${td} text-right`}>{fmtINR(ret.itc.ineligible.samt, true)}</td>
                          <td className={`${td} text-right`}>{fmtINR(ret.itc.ineligible.iamt + ret.itc.ineligible.camt + ret.itc.ineligible.samt, true)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className={`${card} overflow-hidden`}>
                  <div className="px-4 py-3 border-b"><h3 className="font-semibold text-gray-700 text-sm">Tax payable in cash (estimate)</h3></div>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b">
                      <tr>{['', 'IGST', 'CGST', 'SGST', 'Total'].map((h, i) => <th key={h + i} className={`${th} ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      <tr>
                        <td className={td}>Pay in cash</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.payable.cash.iamt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.payable.cash.camt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.payable.cash.samt, true)}</td>
                        <td className={`${td} text-right font-bold`}>{fmtINR(ret.payable.cash.iamt + ret.payable.cash.camt + ret.payable.cash.samt, true)}</td>
                      </tr>
                      <tr className="text-gray-500">
                        <td className={td}>Credit carried forward</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.payable.creditLeft.iamt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.payable.creditLeft.camt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.payable.creditLeft.samt, true)}</td>
                        <td className={`${td} text-right`}>{fmtINR(ret.payable.creditLeft.iamt + ret.payable.creditLeft.camt + ret.payable.creditLeft.samt, true)}</td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="px-4 py-2 text-xs text-gray-400 border-t">
                    This month only — credit left over from earlier months (your electronic credit ledger) is not included. The portal works out the final amount.
                  </div>
                </div>

                <div className="flex items-start gap-2 bg-blue-50 border border-blue-200 text-blue-800 rounded-lg p-3 text-sm">
                  <Info size={16} className="shrink-0 mt-0.5" />
                  <div>You can only claim ITC that your suppliers have reported — compare Table 4 with your <b>GSTR-2B</b> on the portal before filing.</div>
                </div>

                <div className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-1">
                  <div className="font-semibold text-gray-600">How to file GSTR-3B</div>
                  <div>1. File GSTR-1 first — the portal fills Table 3.1 of GSTR-3B from it.</div>
                  <div>2. On gst.gov.in → Returns Dashboard → GSTR-3B → Prepare Online. Check Table 3.1 against the figures above (or upload this JSON from the offline tool).</div>
                  <div>3. Check Table 4 (ITC) against your GSTR-2B, pay the balance, then file with DSC or EVC.</div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Layout>
  );
}
