import { describe, it, expect } from 'vitest';
import { computePurchaseBill, validatePurchaseBill, stateFromGstin, purchaseItc, type PurchaseDraft } from '../../utils/purchase';
import { buildGstReturn, setOff } from '../../utils/gstReturn';
import type { BusinessProfile } from '../../types';

const BP: BusinessProfile = {
  name: 'Test Mills', address1: '1 Mill Road', city: 'Jaipur', state: 'Rajasthan',
  pinCode: '302001', gstin: '08AAAAA0000A1Z5', fssai: '12345678901234', mobile: '9000000000', gstEnabled: true,
};

const draft = (over: Partial<PurchaseDraft> = {}): PurchaseDraft => ({
  id: 'p1', supplierName: 'Sharma Packaging', supplierGstin: '08CCCCC2222C1Z8', supplierState: 'Rajasthan',
  billNo: 'SP/101', billDate: '05/12/2026', itcEligible: true,
  items: [
    { description: 'PP bags 26 kg', hsnCode: '6305', quantity: 1000, unit: 'NOS', taxableValue: 8000, gstRate: 5 },
    { description: 'Printing', hsnCode: '4911', quantity: 1, unit: 'NOS', taxableValue: 1000.5, gstRate: 18 },
  ],
  otherCharges: 250,
  ...over,
});

describe('purchase bills', () => {
  it('splits GST by state and totals the bill', () => {
    const b = computePurchaseBill(draft(), BP.state);
    expect(b.isInterState).toBe(false);
    expect(b.items[0]).toMatchObject({ cgst: 200, sgst: 200, igst: 0 });
    expect(b.items[1]).toMatchObject({ cgst: 90.05, sgst: 90.04, igst: 0 }); // 180.09 split without losing a paisa
    expect(b).toMatchObject({ taxableTotal: 9000.5, cgstTotal: 290.05, sgstTotal: 290.04, igstTotal: 0, totalAmount: 9831, roundOff: 0.41 });
    expect(validatePurchaseBill(b)).toEqual([]);

    const inter = computePurchaseBill(draft({ supplierGstin: '27CCCCC2222C1Z8', supplierState: 'Maharashtra' }), BP.state);
    expect(inter).toMatchObject({ isInterState: true, cgstTotal: 0, sgstTotal: 0, igstTotal: 580.09 });
  });

  it('reads the state from a GSTIN and checks it', () => {
    expect(stateFromGstin('27CCCCC2222C1Z8')).toBe('Maharashtra');
    const b = computePurchaseBill(draft({ supplierGstin: '27CCCCC2222C1Z8' }), BP.state);
    expect(validatePurchaseBill(b).join(' ')).toMatch(/registered in Maharashtra/);
  });

  it('needs a GSTIN to claim ITC', () => {
    const b = computePurchaseBill(draft({ supplierGstin: '' }), BP.state);
    expect(validatePurchaseBill(b).join(' ')).toMatch(/needs the supplier GSTIN/);
    expect(validatePurchaseBill({ ...b, itcEligible: false })).toEqual([]);
  });

  it('separates claimed and blocked credit', () => {
    const a = computePurchaseBill(draft(), BP.state);
    const blocked = computePurchaseBill(draft({ id: 'p2', billNo: 'X', itcEligible: false }), BP.state);
    const unregistered = computePurchaseBill(draft({ id: 'p3', billNo: 'Y', supplierGstin: '', itcEligible: false, items: [{ description: 'Wheat', hsnCode: '1001', quantity: 10, unit: 'QTL', taxableValue: 25000, gstRate: 0 }] }), BP.state);
    const itc = purchaseItc([a, blocked, unregistered]);
    expect(itc.eligible).toEqual({ iamt: 0, camt: 290.05, samt: 290.04 });
    expect(itc.ineligible).toEqual({ iamt: 0, camt: 290.05, samt: 290.04 });
    expect(itc.bills).toBe(1);
  });
});

describe('ITC set-off', () => {
  it('uses IGST credit first, and never CGST against SGST', () => {
    // IGST credit 100 pays IGST 30, then CGST 50, then 20 of SGST.
    expect(setOff({ iamt: 30, camt: 50, samt: 50 }, { iamt: 100, camt: 0, samt: 0 }))
      .toEqual({ cash: { iamt: 0, camt: 0, samt: 30 }, creditLeft: { iamt: 0, camt: 0, samt: 0 } });
    // CGST credit cannot pay SGST; extra CGST credit pays IGST.
    expect(setOff({ iamt: 10, camt: 20, samt: 20 }, { iamt: 0, camt: 40, samt: 0 }))
      .toEqual({ cash: { iamt: 0, camt: 0, samt: 20 }, creditLeft: { iamt: 0, camt: 10, samt: 0 } });
  });

  it('puts purchase ITC into GSTR-3B Table 4', () => {
    const p = computePurchaseBill(draft(), BP.state);
    const r = buildGstReturn([], BP, 12, 2026, [p]);
    const itc = (r.gstr3b as any).itc_elg;
    expect(itc.itc_avl.find((x: any) => x.ty === 'OTH')).toEqual({ ty: 'OTH', iamt: 0, camt: 290.05, samt: 290.04, csamt: 0 });
    expect(r.payable.creditLeft).toEqual({ iamt: 0, camt: 290.05, samt: 290.04 });
    // A bill from another month is ignored.
    expect(buildGstReturn([], BP, 11, 2026, [p]).itc.bills).toBe(0);
  });
});
