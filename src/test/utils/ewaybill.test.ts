import { describe, it, expect } from 'vitest';
import { buildEwayBillJson, validateEwb, stateCode, ewayBillFileName, GST_STATE_CODES } from '../../utils/ewaybill';
import { INDIAN_STATES } from '../../data/products';
import type { BusinessProfile, Customer, Invoice } from '../../types';

const BP: BusinessProfile = {
  name: 'Test Mills', address1: '1 Mill Road', city: 'Jaipur', state: 'Rajasthan',
  pinCode: '302001', gstin: '08AAAAA0000A1Z5', fssai: '12345678901234',
  mobile: '9000000000', gstEnabled: true,
};

const CUST: Customer = {
  id: 'CUST-001', name: 'Ramesh', firmName: 'Ramesh Kirana', mobile: '9876543210',
  address1: 'Shop 5, Gandhi Market', city: 'Delhi', state: 'Delhi', pinCode: '110001',
  customerType: 'Retailer', creditLimit: 0, paymentTerms: 'Cash',
  openingBalance: 0, createdOn: '01/01/2026', active: true,
};

function invoice(over: Partial<Invoice> = {}): Invoice {
  return {
    id: 'x', invoiceNo: 'INV/2627/12/05', invoiceDate: '16/12/2026', invoiceTime: '10:00',
    customerId: CUST.id, customerSnapshot: CUST,
    items: [
      { skuId: 'WF-10P', quantity: 100, rate: 300, product: 'Shikharji Atta', variant: '10 kg Packet',
        weight: 10, hsnCode: '1101', gstRate: 5, taxableValue: 30000, cgst: 0, sgst: 0, igst: 1500,
        lineTotal: 31500, unit: 'Packet' },
      { skuId: 'WF-50K', quantity: 20, rate: 1375, product: 'Shikharji Atta', variant: '50 kg Bag',
        weight: 50, hsnCode: '1101', gstRate: 0, taxableValue: 27500, cgst: 0, sgst: 0, igst: 0,
        lineTotal: 27500, unit: 'Bag' },
    ],
    subtotal: 57500, cgstTotal: 0, sgstTotal: 0, igstTotal: 1500, totalGST: 1500,
    discountType: 'flat', discountValue: 500, discountAmount: 500,
    transportCharges: 1000, roundOff: 0, grandTotal: 59500,
    isInterState: true, paymentMode: 'Credit', amountInWords: '', financialYear: '2627', cancelled: false,
    ...over,
  };
}

const ROAD = { transMode: 1 as const, distanceKm: 270, vehicleNo: 'rj 14 gb 1234' };

describe('e-way bill JSON', () => {
  it('has a GST state code for every selectable state', () => {
    for (const s of INDIAN_STATES) expect(stateCode(s), s).toBeTypeOf('number');
    expect(Object.keys(GST_STATE_CODES)).toHaveLength(INDIAN_STATES.length);
  });

  it('builds a bill whose totals reconcile with the invoice total', () => {
    const json = buildEwayBillJson(invoice(), BP, ROAD);
    expect(json.version).toBe('1.0.0621');
    const b = json.billLists[0];
    expect(b).toMatchObject({
      userGstin: '08AAAAA0000A1Z5', fromGstin: '08AAAAA0000A1Z5', supplyType: 'O', subSupplyType: 1,
      docType: 'INV', docNo: 'INV/2627/12/05', docDate: '16/12/2026',
      fromPincode: 302001, fromStateCode: 8, toPincode: 110001, toStateCode: 7,
      toGstin: 'URP', toTrdName: 'Ramesh Kirana',
      totalValue: 57500, igstValue: 1500, cgstValue: 0, sgstValue: 0, totInvValue: 59500,
      OthValue: 500, transMode: 1, transDistance: 270, vehicleNo: 'RJ14GB1234', vehicleType: 'R',
    });
    expect(b.totalValue + b.cgstValue + b.sgstValue + b.igstValue + b.OthValue).toBeCloseTo(b.totInvValue);
    expect(b.itemList[0]).toMatchObject({ hsnCode: 1101, quantity: 100, qtyUnit: 'PAC', taxableAmount: 30000, igstRate: 5, cgstRate: 0 });
    expect(b.itemList[1]).toMatchObject({ qtyUnit: 'BAG', igstRate: 0 });
  });

  it('uses the customer GSTIN and splits rates for intra-state bills', () => {
    const inv = invoice({
      customerSnapshot: { ...CUST, state: 'Rajasthan', pinCode: '305001', gstin: '08bbbbb1111b1z5' },
      items: [{ ...invoice().items[0], igst: 0, cgst: 750, sgst: 750 }],
      igstTotal: 0, cgstTotal: 750, sgstTotal: 750, subtotal: 30000, grandTotal: 31500,
      discountAmount: undefined, transportCharges: undefined,
    });
    const b = buildEwayBillJson(inv, BP, ROAD).billLists[0];
    expect(b.toGstin).toBe('08BBBBB1111B1Z5');
    expect(b.itemList[0]).toMatchObject({ cgstRate: 2.5, sgstRate: 2.5, igstRate: 0 });
    expect(b.OthValue).toBe(0);
  });

  it('reports missing transport details', () => {
    const errs = validateEwb(invoice({ customerSnapshot: { ...CUST, pinCode: undefined } }), BP, { transMode: 1, distanceKm: 0 });
    expect(errs.join(' ')).toMatch(/PIN code/);
    expect(errs.join(' ')).toMatch(/Distance/);
    expect(errs.join(' ')).toMatch(/vehicle number/);
    expect(validateEwb(invoice(), BP, ROAD)).toEqual([]);
    expect(validateEwb(invoice({ docType: 'proforma' }), BP, ROAD)).not.toEqual([]);
  });

  it('names the file after the invoice number', () => {
    expect(ewayBillFileName(invoice())).toBe('EWB_INV-2627-12-05.json');
  });
});
