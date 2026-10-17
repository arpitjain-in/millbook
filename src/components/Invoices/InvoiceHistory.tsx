import React, { useState, useEffect, useCallback } from 'react';
import { Search, FileText, XCircle, ArrowLeftRight, ChevronLeft, ChevronRight, Truck, Lock, EyeOff, Loader2, AlertCircle } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { fmtINR, fmtWeight } from '../../utils/format';
import Layout from '../Layout/Layout';
import DeletePasswordModal from './DeletePasswordModal';
import TruckLoadSheet from './TruckLoadSheet';
import type { Invoice } from '../../types';
import * as realDb from '../../lib/db';
import * as demoDb from '../../lib/db.demo';
import { API_ENABLED } from '../../lib/api';
import * as apiDb from '../../lib/db.api';

const db = import.meta.env.VITE_DEMO_MODE === 'true' ? demoDb : realDb;

const PAGE_SIZE = 25;

export default function InvoiceHistory() {
  const { orgId, navigate, cancelInvoice, updateInvoicePaymentMode, loadRemainingData } = useStore();
  const [totalRevenue, setTotalRevenue] = useState<number | null>(null);
  const [docTab, setDocTab] = useState<'invoice' | 'proforma'>('invoice');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showCancelled, setShowCancelled] = useState(false);
  const [paymentFilter, setPaymentFilter] = useState<'All' | 'Cash' | 'Credit'>('All');
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [pendingPaymentModeId, setPendingPaymentModeId] = useState<string | null>(null);

  // Server-side paginated rows for the table — only the current page is ever fetched.
  const [rows, setRows] = useState<Invoice[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [truckMode, setTruckMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showLoadSheet, setShowLoadSheet] = useState(false);
  const [revenueVisible, setRevenueVisible] = useState(false);
  const [showRevenuePasswordModal, setShowRevenuePasswordModal] = useState(false);

  const isProformaTab = docTab === 'proforma';

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadPage = useCallback(async (pageNum: number) => {
    const activeOrgId = orgId ?? db.FIXED_ORG_ID;
    setLoading(true);
    setLoadError(null);
    try {
      const source = API_ENABLED ? apiDb : db;
      const result = isProformaTab
        ? await source.loadProformaInvoicesPage(activeOrgId, pageNum, PAGE_SIZE, debouncedSearch, paymentFilter)
        : await source.loadInvoicesPage(activeOrgId, pageNum, PAGE_SIZE, debouncedSearch, paymentFilter, showCancelled);
      setRows(result.invoices);
      setTotalCount(result.totalCount);
      setPage(pageNum);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load invoices');
    } finally {
      setLoading(false);
    }
  }, [orgId, isProformaTab, debouncedSearch, paymentFilter, showCancelled]);

  // Re-fetch page 1 whenever the tab, search, or filters change.
  useEffect(() => { loadPage(1); }, [loadPage]);

  // Cancel/edit-payment-mode always act on a row that's currently on screen,
  // so looking it up in the current page (`rows`) is enough — no need for
  // the org's whole invoice history to be loaded just for this.
  const pendingInvoice = pendingCancelId ? rows.find(i => i.id === pendingCancelId) : null;
  const pendingPaymentModeInvoice = pendingPaymentModeId ? rows.find(i => i.id === pendingPaymentModeId) : null;

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const handleDocTabChange = (tab: 'invoice' | 'proforma') => {
    setDocTab(tab);
    setTruckMode(false);
    setSelectedIds(new Set());
    setShowLoadSheet(false);
  };

  const handleTruckModeToggle = () => {
    if (truckMode) {
      setSelectedIds(new Set());
      setShowLoadSheet(false);
    }
    setTruckMode(m => !m);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Truck-load selection also only ever happens against the current page.
  const selectedInvoices = rows.filter(inv => selectedIds.has(inv.id));

  return (
    <>
    <Layout
      title={isProformaTab ? 'Proforma Invoices' : 'Invoice History'}
      actions={
        <div className="flex items-center gap-3">
          <div className="flex rounded-xl border border-slate-200 overflow-hidden text-sm">
            {(['invoice', 'proforma'] as const).map(tab => (
              <button
                key={tab}
                onClick={() => handleDocTabChange(tab)}
                className={`px-3 py-2 whitespace-nowrap transition-colors ${
                  docTab === tab
                    ? 'bg-indigo-500 text-white font-medium'
                    : 'bg-white text-slate-500 hover:bg-slate-50'
                }`}
              >
                {tab === 'invoice' ? 'Tax Invoices' : 'Proforma'}
              </button>
            ))}
          </div>
          {!isProformaTab && (
            <button
              onClick={handleTruckModeToggle}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-medium transition-colors ${
                truckMode
                  ? 'bg-indigo-500 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Truck size={15} />
              Truck Load
            </button>
          )}
          {!isProformaTab && (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <span>Total Revenue:</span>
              {revenueVisible ? (
                <>
                  <span className="font-bold text-gray-800">
                    {totalRevenue == null ? <Loader2 size={14} className="animate-spin inline" /> : fmtINR(totalRevenue)}
                  </span>
                  <button
                    onClick={() => setRevenueVisible(false)}
                    className="text-slate-400 hover:text-slate-600 transition-colors"
                    title="Hide total revenue"
                  >
                    <EyeOff size={14} />
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setShowRevenuePasswordModal(true)}
                  className="flex items-center gap-1.5 font-bold text-gray-400 hover:text-gray-600 transition-colors"
                  title="Show total revenue"
                >
                  <span className="tracking-widest">••••••</span>
                  <Lock size={13} />
                </button>
              )}
            </div>
          )}
        </div>
      }
    >
      {truckMode && (
        <div className="mb-3 flex items-center gap-2 px-3 py-2 bg-indigo-50 border border-indigo-100 rounded-xl text-sm text-indigo-700">
          <Truck size={14} />
          <span>
            Select invoices to generate a load sheet.{' '}
            {selectedIds.size > 0
              ? <><strong>{selectedIds.size}</strong> invoice{selectedIds.size !== 1 ? 's' : ''} selected.</>
              : 'None selected yet.'}
          </span>
        </div>
      )}

      {/* Filters */}
      <div className="flex items-center gap-4 mb-4">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by invoice no, customer name, mobile or date..."
            className="w-full border border-slate-200 rounded-xl pl-9 pr-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white"
          />
        </div>
        <div className="flex rounded-xl border border-slate-200 overflow-hidden text-sm">
          {(['All', 'Cash', 'Credit'] as const).map(mode => (
            <button
              key={mode}
              onClick={() => setPaymentFilter(mode)}
              className={`px-3 py-2 whitespace-nowrap transition-colors ${
                paymentFilter === mode
                  ? 'bg-indigo-500 text-white font-medium'
                  : 'bg-white text-slate-500 hover:bg-slate-50'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
        {!isProformaTab && (
          <label className="flex items-center gap-2 text-sm text-slate-500 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showCancelled}
              onChange={e => setShowCancelled(e.target.checked)}
              className="rounded"
            />
            Show cancelled
          </label>
        )}
      </div>

      {loadError && !loading && (
        <div className="flex items-center gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4 text-red-700 text-sm">
          <AlertCircle size={16} className="shrink-0" />
          <span>{loadError}</span>
          <button onClick={() => loadPage(page)} className="ml-auto underline text-red-600 hover:text-red-800">Retry</button>
        </div>
      )}

      {loading && (
        <div className="flex items-center justify-center py-16 text-slate-400 gap-2">
          <Loader2 size={20} className="animate-spin" />
          <span className="text-sm">Loading invoices…</span>
        </div>
      )}

      {!loading && !loadError && (
      <>
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        {rows.length === 0 ? (
          <div className="text-center py-12 text-slate-400 text-sm">
            {totalCount === 0 && !debouncedSearch && paymentFilter === 'All' && !showCancelled
              ? isProformaTab ? 'No proforma invoices yet.' : 'No invoices yet. Create your first order!'
              : isProformaTab ? 'No proforma invoices match your search.' : 'No invoices match your search.'}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                {truckMode && <th className="px-4 py-3" />}
                {[
                  isProformaTab ? 'Proforma No' : 'Invoice No', 'Date', 'Customer', 'Items', 'Weight', 'Subtotal', 'GST', 'Grand Total', 'Payment',
                  ...(isProformaTab ? [] : ['Status']),
                  '',
                ].map(h => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-slate-400 uppercase tracking-wide">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.map(inv => (
                <tr
                  key={inv.id}
                  className={`hover:bg-slate-50 transition-colors ${inv.cancelled ? 'opacity-50' : ''} ${truckMode && selectedIds.has(inv.id) ? 'bg-indigo-50 hover:bg-indigo-50' : ''}`}
                >
                  {truckMode && (
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(inv.id)}
                        onChange={() => toggleSelect(inv.id)}
                        disabled={inv.cancelled}
                        className="rounded accent-indigo-500 disabled:opacity-30"
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 font-mono text-indigo-500 font-semibold text-xs">{inv.invoiceNo}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {inv.invoiceDate}
                    <div className="text-xs text-slate-400">{inv.invoiceTime}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-800">{inv.customerSnapshot.name}</div>
                    <div className="text-xs text-slate-400">{inv.customerSnapshot.mobile}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-500 text-center">{inv.items.length}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {fmtWeight(inv.items.reduce((sum, i) => sum + i.weight * i.quantity, 0))}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{fmtINR(inv.subtotal)}</td>
                  <td className="px-4 py-3 text-slate-400">{fmtINR(inv.totalGST)}</td>
                  <td className="px-4 py-3 font-bold text-slate-800">{fmtINR(inv.grandTotal)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        inv.paymentMode === 'Cash' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                      }`}>{inv.paymentMode}</span>
                      {!isProformaTab && !inv.cancelled && (
                        <button
                          onClick={() => setPendingPaymentModeId(inv.id)}
                          className="text-slate-300 hover:text-slate-500 transition-colors"
                          title={`Switch to ${inv.paymentMode === 'Cash' ? 'Credit' : 'Cash'}`}
                        >
                          <ArrowLeftRight size={12} />
                        </button>
                      )}
                    </div>
                  </td>
                  {!isProformaTab && (
                    <td className="px-4 py-3">
                      {inv.cancelled ? (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-600">Cancelled</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-700">Active</span>
                      )}
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => navigate('invoice-view', { invoiceId: inv.id })}
                        className="text-indigo-400 hover:text-indigo-600 transition-colors" title="View"
                      >
                        <FileText size={15} />
                      </button>
                      {!isProformaTab && !inv.cancelled && (
                        <button
                          onClick={() => setPendingCancelId(inv.id)}
                          className="text-red-400 hover:text-red-600 transition-colors" title="Cancel"
                        >
                          <XCircle size={15} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-xs text-slate-400">
          {totalCount} {isProformaTab ? 'proforma invoice' : 'invoice'}{totalCount !== 1 ? 's' : ''} found
        </span>
        {totalPages > 1 && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => loadPage(page - 1)}
              disabled={page === 1}
              className="p-1.5 border border-slate-200 rounded-lg text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-xs text-slate-500 px-1">Page {page} of {totalPages}</span>
            <button
              onClick={() => loadPage(page + 1)}
              disabled={page >= totalPages}
              className="p-1.5 border border-slate-200 rounded-lg text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      </>
      )}

      {/* Bottom padding so the fixed bar doesn't cover the last row */}
      {truckMode && selectedIds.size > 0 && <div className="h-16" />}
    </Layout>

    {/* Sticky truck load action bar */}
    {truckMode && selectedIds.size > 0 && (
      <div className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-between px-6 py-3 bg-indigo-600 text-white shadow-2xl">
        <span className="text-sm font-medium">
          {selectedIds.size} invoice{selectedIds.size !== 1 ? 's' : ''} selected
        </span>
        <button
          onClick={() => setShowLoadSheet(true)}
          className="flex items-center gap-2 bg-white text-indigo-600 px-4 py-2 rounded-xl text-sm font-bold hover:bg-indigo-50 transition-colors"
        >
          <Truck size={15} />
          View Load Sheet
        </button>
      </div>
    )}

    {showLoadSheet && (
      <TruckLoadSheet
        invoices={selectedInvoices}
        onClose={() => setShowLoadSheet(false)}
      />
    )}

    {pendingInvoice && (
      <DeletePasswordModal
        invoiceNo={pendingInvoice.invoiceNo}
        customerName={pendingInvoice.customerSnapshot.name}
        invoiceDate={pendingInvoice.invoiceDate}
        grandTotal={pendingInvoice.grandTotal}
        paymentMode={pendingInvoice.paymentMode}
        onConfirm={() => {
          const cancel = () => {
            cancelInvoice(pendingInvoice);
            setPendingCancelId(null);
            // Keep the currently-loaded page in sync without an extra round-trip.
            setRows(rs => showCancelled
              ? rs.map(r => r.id === pendingInvoice.id ? { ...r, cancelled: true } : r)
              : rs.filter(r => r.id !== pendingInvoice.id));
            if (!showCancelled) setTotalCount(c => Math.max(0, c - 1));
          };
          // Cancelling still goes through the store, which needs its stock
          // data; API mode loads that only when it is first needed.
          if (useStore.getState().fullDataLoaded) cancel();
          else loadRemainingData().then(cancel);
        }}
        onCancel={() => setPendingCancelId(null)}
      />
    )}

    {showRevenuePasswordModal && (
      <DeletePasswordModal
        invoiceNo=""
        title="View Total Revenue"
        description="Enter the 4-digit password to view total revenue."
        skipConfirmStep
        onConfirm={(pin) => {
          setRevenueVisible(true);
          setShowRevenuePasswordModal(false);
          const activeOrgId = orgId ?? db.FIXED_ORG_ID;
          (API_ENABLED ? apiDb.getInvoiceTotalRevenue(pin) : db.getInvoiceTotalRevenue(activeOrgId))
            .then(setTotalRevenue)
            .catch(err => console.error('Failed to load total revenue', err));
        }}
        onCancel={() => setShowRevenuePasswordModal(false)}
      />
    )}

    {pendingPaymentModeInvoice && (
      <DeletePasswordModal
        invoiceNo={pendingPaymentModeInvoice.invoiceNo}
        title="Change Payment Mode"
        description={
          `Switch invoice ${pendingPaymentModeInvoice.invoiceNo} from ${pendingPaymentModeInvoice.paymentMode} to ${pendingPaymentModeInvoice.paymentMode === 'Cash' ? 'Credit' : 'Cash'}. Enter the 4-digit password to confirm.`
        }
        onConfirm={() => {
          const newMode = pendingPaymentModeInvoice.paymentMode === 'Cash' ? 'Credit' : 'Cash';
          updateInvoicePaymentMode(pendingPaymentModeInvoice.id, newMode);
          setPendingPaymentModeId(null);
          // Keep the currently-loaded page in sync without an extra round-trip.
          const stillMatchesFilter = paymentFilter === 'All' || paymentFilter === newMode;
          setRows(rs => stillMatchesFilter
            ? rs.map(r => r.id === pendingPaymentModeInvoice.id ? { ...r, paymentMode: newMode } : r)
            : rs.filter(r => r.id !== pendingPaymentModeInvoice.id));
          if (!stillMatchesFilter) setTotalCount(c => Math.max(0, c - 1));
        }}
        onCancel={() => setPendingPaymentModeId(null)}
      />
    )}
    </>
  );
}
