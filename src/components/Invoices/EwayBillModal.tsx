import { useMemo, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import Modal from '../common/Modal';
import type { BusinessProfile, Invoice } from '../../types';
import {
  buildEwayBillJson, ewayBillFileName, validateEwb, type EwbTransport, type TransMode,
} from '../../utils/ewaybill';
import { fmtINR } from '../../utils/format';

const LAST_KEY = 'millbook.ewb.last';

interface Props {
  open: boolean;
  onClose: () => void;
  invoice: Invoice;
  businessProfile: BusinessProfile;
}

/** Remember the last vehicle / transporter so repeat loads are quick. */
function loadLast(): Partial<EwbTransport> {
  try { return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}'); } catch { return {}; }
}

export default function EwayBillModal({ open, onClose, invoice, businessProfile }: Props) {
  const last = useMemo(loadLast, [open]);
  const [transMode, setTransMode] = useState<TransMode>(1);
  const [vehicleNo, setVehicleNo] = useState(last.vehicleNo ?? '');
  const [distance, setDistance] = useState('');
  const [toPincode, setToPincode] = useState(invoice.customerSnapshot.pinCode ?? '');
  const [transporterName, setTransporterName] = useState(last.transporterName ?? '');
  const [transporterId, setTransporterId] = useState(last.transporterId ?? '');
  const [transDocNo, setTransDocNo] = useState('');
  const [transDocDate, setTransDocDate] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  const transport = (): EwbTransport => ({
    transMode,
    distanceKm: Number(distance),
    vehicleNo,
    transporterId,
    transporterName,
    transDocNo,
    transDocDate: transDocDate ? transDocDate.split('-').reverse().join('/') : '',
    toPincode,
  });

  const handleDownload = () => {
    const t = transport();
    const errs = validateEwb(invoice, businessProfile, t);
    setErrors(errs);
    if (errs.length) return;

    const json = buildEwayBillJson(invoice, businessProfile, t);
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = ewayBillFileName(invoice);
    a.click();
    URL.revokeObjectURL(url);

    try {
      localStorage.setItem(LAST_KEY, JSON.stringify({ vehicleNo, transporterName, transporterId }));
    } catch { /* storage unavailable – ignore */ }
    onClose();
  };

  const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400';
  const label = 'block text-sm font-medium text-gray-700 mb-1';
  const road = transMode === 1;

  return (
    <Modal open={open} onClose={onClose} title={`E-Way Bill JSON – ${invoice.invoiceNo}`}>
      <div className="space-y-4">
        <div className="text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded-lg p-3">
          <div><b>{invoice.customerSnapshot.firmName || invoice.customerSnapshot.name}</b>, {invoice.customerSnapshot.city}</div>
          <div>Invoice value: <b>{fmtINR(invoice.grandTotal)}</b> · Date: {invoice.invoiceDate}</div>
          {invoice.grandTotal < 50000 && (
            <div className="text-amber-700 mt-1">Invoice value is below ₹50,000 — an e-way bill is usually not mandatory.</div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={label}>Mode of Transport</label>
            <select value={transMode} onChange={e => setTransMode(Number(e.target.value) as TransMode)} className={input}>
              <option value={1}>Road</option>
              <option value={2}>Rail</option>
              <option value={3}>Air</option>
              <option value={4}>Ship</option>
            </select>
          </div>
          <div>
            <label className={label}>Approx. Distance (km) <span className="text-red-500">*</span></label>
            <input type="number" min={1} max={4000} value={distance} onChange={e => setDistance(e.target.value)} placeholder="e.g. 45" className={input} />
          </div>
          {road && (
            <div>
              <label className={label}>Vehicle Number <span className="text-red-500">*</span></label>
              <input value={vehicleNo} onChange={e => setVehicleNo(e.target.value.toUpperCase())} placeholder="RJ14GB1234" className={input} />
            </div>
          )}
          <div>
            <label className={label}>Delivery PIN Code <span className="text-red-500">*</span></label>
            <input value={toPincode} onChange={e => setToPincode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6-digit PIN" className={input} />
          </div>
          <div>
            <label className={label}>Transporter Name</label>
            <input value={transporterName} onChange={e => setTransporterName(e.target.value)} placeholder="Optional" className={input} />
          </div>
          <div>
            <label className={label}>Transporter ID</label>
            <input value={transporterId} onChange={e => setTransporterId(e.target.value.toUpperCase())} placeholder="Optional, 15 chars" className={input} />
          </div>
          <div>
            <label className={label}>{road ? 'LR / Doc No.' : 'RR / AWB / BL No.'} {!road && <span className="text-red-500">*</span>}</label>
            <input value={transDocNo} onChange={e => setTransDocNo(e.target.value)} placeholder={road ? 'Optional' : ''} className={input} />
          </div>
          <div>
            <label className={label}>Doc Date {!road && <span className="text-red-500">*</span>}</label>
            <input type="date" value={transDocDate} onChange={e => setTransDocDate(e.target.value)} className={input} />
          </div>
        </div>

        {errors.length > 0 && (
          <ul className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-3 list-disc pl-6 space-y-0.5">
            {errors.map(e => <li key={e}>{e}</li>)}
          </ul>
        )}

        <div className="text-xs text-gray-500">
          Upload the downloaded file at{' '}
          <a href="https://ewaybillgst.gov.in" target="_blank" rel="noreferrer" className="text-indigo-600 inline-flex items-center gap-0.5">
            ewaybillgst.gov.in <ExternalLink size={11} />
          </a>{' '}
          → e-Waybill → Generate Bulk.
        </div>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="border border-gray-300 px-4 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={handleDownload} className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-medium">
            <Download size={14} /> Download JSON
          </button>
        </div>
      </div>
    </Modal>
  );
}
