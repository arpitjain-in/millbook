import { describe, it, expect } from 'vitest';
import { checkGstin, gstinCheckChar, normaliseGstin } from '../../utils/gstin';

describe('GSTIN verification', () => {
  it('accepts a GSTIN with the right check digit', () => {
    const r = checkGstin('27AAPFU0939F1ZV');
    expect(r).toMatchObject({ status: 'valid', stateName: 'Maharashtra', pan: 'AAPFU0939F', problems: [] });
    expect(gstinCheckChar('29AAGCB7383J1Z')).toBe('4');
  });

  it('cleans spaces and case', () => {
    expect(normaliseGstin(' 27aapfu0939f1zv ')).toBe('27AAPFU0939F1ZV');
    expect(checkGstin('27 aapfu 0939f1zv').status).toBe('valid');
  });

  it('catches typos with the check digit', () => {
    const r = checkGstin('27AAPFU0939F1ZW');
    expect(r.status).toBe('invalid');
    expect(r.problems.join(' ')).toMatch(/should be "V"/);
    // Two characters swapped.
    expect(checkGstin('27AAPFU0399F1ZV').status).toBe('invalid');
  });

  it('explains format problems', () => {
    expect(checkGstin('27AAPFU0939').problems[0]).toMatch(/15 characters — this has 11/);
    expect(checkGstin('45AAPFU0939F1ZV').problems.join(' ')).toMatch(/not a GST state code/);
    expect(checkGstin('27AAPF10939F1ZV').problems.join(' ')).toMatch(/PAN/);
    expect(checkGstin('').status).toBe('empty');
  });

  it('flags a state that does not match', () => {
    expect(checkGstin('27AAPFU0939F1ZV', 'Rajasthan').stateMismatch).toMatch(/registered in Maharashtra.*Rajasthan/);
    expect(checkGstin('27AAPFU0939F1ZV', 'maharashtra').stateMismatch).toBeUndefined();
  });
});
