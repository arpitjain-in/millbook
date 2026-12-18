import { useState } from 'react';
import { CheckCircle2, XCircle, AlertTriangle, ExternalLink, Copy } from 'lucide-react';
import { checkGstin, GST_PORTAL_SEARCH_URL } from '../../utils/gstin';

interface Props {
  gstin?: string;
  /** State selected on the form, to warn when the GSTIN belongs to another state. */
  state?: string;
  /** Called with the GSTIN's state so the form can fill / correct its state field. */
  onUseState?: (state: string) => void;
}

/**
 * Shown under a GSTIN field: an instant offline check (format, state code,
 * check digit) and a button to confirm the business on the GST portal.
 */
export default function GstinVerify({ gstin, state, onUseState }: Props) {
  const r = checkGstin(gstin, state);
  const [copied, setCopied] = useState(false);
  if (r.status === 'empty') return null;

  const openPortal = async () => {
    try { await navigator.clipboard.writeText(r.gstin); setCopied(true); setTimeout(() => setCopied(false), 4000); } catch { /* clipboard blocked – still open */ }
    window.open(GST_PORTAL_SEARCH_URL, '_blank', 'noopener');
  };

  if (r.status === 'invalid') {
    return (
      <div className="mt-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
        <div className="flex items-center gap-1.5 font-semibold"><XCircle size={13} /> Invalid GSTIN</div>
        <ul className="mt-0.5 ml-5 list-disc space-y-0.5">{r.problems.map(p => <li key={p}>{p}</li>)}</ul>
      </div>
    );
  }

  return (
    <div className={`mt-1.5 rounded-lg border px-3 py-2 text-xs ${r.stateMismatch ? 'border-amber-200 bg-amber-50' : 'border-green-200 bg-green-50'}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-green-800">
          <CheckCircle2 size={13} className="text-green-600" />
          <span className="font-semibold">Valid format</span>
          <span className="text-green-700">· {r.stateName ?? `Code ${r.stateCode}`} · PAN {r.pan}</span>
        </div>
        <button
          type="button"
          onClick={openPortal}
          className="flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 font-medium text-indigo-700 hover:bg-indigo-50"
          title="Copies the GSTIN and opens the official GST taxpayer search"
        >
          {copied ? <><Copy size={11} /> Copied — paste on portal</> : <><ExternalLink size={11} /> Verify on GST portal</>}
        </button>
      </div>
      {r.stateMismatch && (
        <div className="mt-1 flex items-center gap-1.5 text-amber-800">
          <AlertTriangle size={12} /> {r.stateMismatch}
          {onUseState && r.stateName && (
            <button type="button" onClick={() => onUseState(r.stateName!)} className="ml-1 font-semibold underline">Use {r.stateName}</button>
          )}
        </div>
      )}
      <div className="mt-1 text-[11px] text-gray-500">
        Check digit is correct. On the portal, confirm the legal name matches and the status is <b>Active</b>.
      </div>
    </div>
  );
}
