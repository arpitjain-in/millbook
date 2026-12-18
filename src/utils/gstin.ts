/**
 * GSTIN verification, done offline: format, state code and check digit.
 *
 * A GSTIN is 15 characters:
 *   2  state code (01–38, 97 other territory, 99 centre)
 *   10 PAN of the business
 *   1  entity number for that PAN in the state (1–9, then A–Z)
 *   1  'Z' by default ('D' for some TDS / non-resident registrations)
 *   1  check character, computed from the first 14 (mod-36 Luhn variant)
 *
 * This catches typos, but not whether the registration is active or whose it
 * is — that needs the GST portal's taxpayer search (it has a CAPTCHA, so the
 * user opens it themselves: GST_PORTAL_SEARCH_URL).
 */
import { GST_STATE_CODES } from './ewaybill';

export const GST_PORTAL_SEARCH_URL = 'https://services.gst.gov.in/services/searchtp';

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Keeps only 0-9 A-Z, upper-cased (drops spaces, dashes, invisible characters). */
export const normaliseGstin = (v?: string) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** The check character for the first 14 characters of a GSTIN. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]);
    if (v < 0) return '';
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export const stateNameForCode = (code: number) =>
  Object.keys(GST_STATE_CODES).find(s => GST_STATE_CODES[s] === code);

export interface GstinCheck {
  status: 'empty' | 'invalid' | 'valid';
  gstin: string;          // normalised
  problems: string[];     // why it is invalid (empty when valid)
  stateCode?: number;
  stateName?: string;
  pan?: string;
  /** Set when valid but the state chosen on the form is different. */
  stateMismatch?: string;
}

export function checkGstin(input?: string, selectedState?: string): GstinCheck {
  const gstin = normaliseGstin(input);
  if (!gstin) return { status: 'empty', gstin, problems: [] };

  const problems: string[] = [];
  if (gstin.length !== 15) {
    problems.push(`Must be 15 characters — this has ${gstin.length}.`);
    return { status: 'invalid', gstin, problems };
  }

  const code = Number(gstin.slice(0, 2));
  const stateName = /^\d{2}$/.test(gstin.slice(0, 2)) ? stateNameForCode(code) : undefined;
  if (!stateName && !(code === 97 || code === 99)) problems.push(`"${gstin.slice(0, 2)}" is not a GST state code.`);

  const pan = gstin.slice(2, 12);
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) problems.push(`Characters 3–12 should be a PAN (5 letters, 4 digits, 1 letter) — "${pan}" is not.`);
  if (!/^[1-9A-Z]$/.test(gstin[12])) problems.push('Character 13 (entity number) must be 1–9 or A–Z.');
  if (!/^[A-Z0-9]$/.test(gstin[13])) problems.push('Character 14 is not valid.');

  if (!problems.length) {
    const expected = gstinCheckChar(gstin.slice(0, 14));
    if (expected !== gstin[14]) problems.push(`Check digit does not match (last character should be "${expected}") — there is likely a typo in this GSTIN.`);
  }

  if (problems.length) return { status: 'invalid', gstin, problems, stateCode: code, stateName, pan };

  const stateMismatch = selectedState && stateName && selectedState.trim().toLowerCase() !== stateName.toLowerCase()
    ? `GSTIN is registered in ${stateName}, but the state selected is ${selectedState}.`
    : undefined;
  return { status: 'valid', gstin, problems: [], stateCode: code, stateName, pan, stateMismatch };
}
