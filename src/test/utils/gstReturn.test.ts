import { describe, it, expect } from 'vitest';
import { buildGstReturn, periodRange, returnPeriod, hsnCsv } from '../../utils/gstReturn';
import type { BusinessProfile, Customer, Invoice, OrderItem } from '../../types';

const BP: BusinessProfile = {
  name: 'Test Mills', address1: '1 Mill Road', city: 'Jaipur', state: 'Rajasthan',
  pinCode: '302001', gstin: '08AAAAA0000A1Z5', fssai: '12345678901234',
  mobile: '9000000000', gstEnabled: true,
};

const cust = (over: Partial<Customer> = {}): Customer => ({
  id: 'C1', name: 'Buyer', mobile: '9876543210', address1: 'Shop 1', city: 'Jaipur', state: 'Rajasthan',
  customerType: 'Retailer', creditLimit: 0, paymentTerms: 'Cash', openingBalance: 0, createdOn: '01/01/2026', active: true,
  ...over,
});

/** 10 kg packet at 5% GST */
const taxed = (qty: number, rate: number, inter: boolean): OrderItem => {
  const tv = qty * rate;
  const tax = tv * 0.05;
  return {
    skuId: 'WF-10P', quantity: qty, rate, product: 'Shikharji Atta', variant: '10 kg Packet', weight: 10,
    hsnCode: '1101', gstRate: 5, taxableValue: tv, unit: 'Packet',
    cgst: inter ? 0 : tax / 2, sgst: inter ? 0 : tax / 2, igst: inter ? tax : 0, lineTotal: tv + tax,
  };
};
/** 50 kg bag at 0% GST */
const nil = (qty: number): OrderItem => ({
  skuId: 'WF-50K', quantity: qty, rate: 1300, product: 'Shikharji Atta', variant: '50 kg Bag', weight: 50,
  hsnCode: '1101', gstRate: 0, taxableValue: qty * 1300, unit: 'Bag', cgst: 0, sgst: 0, igst: 0, lineTotal: qty * 1300,
});

function inv(no: string, items: OrderItem[], customer: Customer, over: Partial<Invoice> = {}): Invoice {
  const subtotal = items.reduce((a, i) => a + i.taxableValue, 0);
  const cgst = items.reduce((a, i) => a + i.cgst, 0);
  const sgst = items.reduce((a, i) => a + i.sgst, 0);
  const igst = items.reduce((a, i) => a + i.igst, 0);
  const exact = subtotal + cgst + sgst + igst;
  const grandTotal = Math.round(exact);
  return {
    id: no, invoiceNo: no, invoiceDate: '15/11/2026', invoiceTime: '10:00', customerId: customer.id, customerSnapshot: customer,
    items, subtotal, cgstTotal: cgst, sgstTotal: sgst, igstTotal: igst, totalGST: cgst + sgst + igst,
    roundOff: Math.round((grandTotal - exact) * 100) / 100, grandTotal,
    isInterState: customer.state !== BP.state, paymentMode: 'Credit', amountInWords: '', financialYear: '2627', cancelled: false,
    ...over,
  };
}

const REG = cust({ id: 'C2', gstin: '08BBBBB1111B1Z5' });
const DELHI = cust({ id: 'C3', state: 'Delhi', city: 'Delhi' });

describe('GST return', () => {
  it('works out the period', () => {
    expect(returnPeriod(11, 2026)).toBe('112026');
    expect(periodRange(2, 2028)).toEqual({ from: '01/02/2028', to: '29/02/2028' });
  });

  it('puts each invoice in the right GSTR-1 table and reconciles GSTR-3B', () => {
    const invoices = [
      inv('INV/2627/11/01', [taxed(10, 330, false), nil(2)], REG),          // B2B + nil
      inv('INV/2627/11/02', [taxed(5, 330, false)], cust()),                // B2C small, intra
      inv('INV/2627/11/03', [taxed(400, 330, true)], DELHI),                // B2C large (₹1.38 lakh, inter-state)
      inv('INV/2627/11/04', [taxed(1, 330, false)], cust(), { cancelled: true }),
      inv('TEST/2627/11/01', [taxed(1, 330, false)], cust({ name: 'Test' })),
      inv('INV/2627/10/09', [taxed(1, 330, false)], cust(), { invoiceDate: '31/10/2026' }), // other month
    ];
    const r = buildGstReturn(invoices, BP, 11, 2026);
    const g = r.gstr1 as any;

    expect(r.counts).toEqual({ total: 5, reported: 3, cancelled: 1, test: 1 });
    expect(g).toMatchObject({ gstin: '08AAAAA0000A1Z5', fp: '112026', version: 'GST3.1.6' });

    expect(g.b2b).toHaveLength(1);
    expect(g.b2b[0].ctin).toBe('08BBBBB1111B1Z5');
    expect(g.b2b[0].inv[0]).toMatchObject({ inum: 'INV/2627/11/01', idt: '15-11-2026', pos: '08', rchrg: 'N', inv_typ: 'R' });
    expect(g.b2b[0].inv[0].itms).toEqual([{ num: 1, itm_det: { rt: 5, txval: 3300, iamt: 0, camt: 82.5, samt: 82.5, csamt: 0 } }]);

    expect(g.b2cl).toEqual([{ pos: '07', inv: [expect.objectContaining({ inum: 'INV/2627/11/03', itms: [{ num: 1, itm_det: { rt: 5, txval: 132000, iamt: 6600, csamt: 0 } }] })] }]);
    expect(g.b2cs).toEqual([{ sply_ty: 'INTRA', pos: '08', typ: 'OE', rt: 5, txval: 1650, iamt: 0, camt: 41.25, samt: 41.25, csamt: 0 }]);
    expect(g.nil.inv).toEqual([{ sply_ty: 'INTRAB2B', nil_amt: 2600, expt_amt: 0, ngsup_amt: 0 }]);

    // HSN split from May 2025: B2B 100 kg taxed + 100 kg nil; B2C 4050 kg taxed.
    expect(g.hsn.hsn_b2b.map((x: any) => [x.rt, x.qty, x.uqc])).toEqual([[0, 100, 'KGS'], [5, 100, 'KGS']]);
    expect(g.hsn.hsn_b2c).toEqual([expect.objectContaining({ num: 1, hsn_sc: '1101', rt: 5, qty: 4050, txval: 133650 })]);

    expect(g.doc_issue.doc_det[0]).toEqual({
      doc_num: 1, docs: [{ num: 1, from: 'INV/2627/11/01', to: 'INV/2627/11/04', totnum: 4, cancel: 1, net_issue: 3 }],
    });

    const s = (r.gstr3b as any).sup_details;
    expect(s.osup_det).toEqual({ txval: 136950, iamt: 6600, camt: 123.75, samt: 123.75, csamt: 0 });
    expect(s.osup_nil_exmp).toEqual({ txval: 2600 });
    // 3.1(a) equals the taxable tables of GSTR-1.
    expect(r.b2b.txval + r.b2cl.txval + r.b2cs.txval).toBe(s.osup_det.txval);
  });

  it('flags a missing business GSTIN and a bad customer GSTIN', () => {
    const r = buildGstReturn([inv('INV/1', [taxed(1, 330, false)], cust({ gstin: 'NOT-A-GSTIN' }))], { ...BP, gstin: '' }, 11, 2026);
    expect(r.warnings.map(w => w.level)).toContain('error');
    expect(r.warnings.some(w => /not valid on INV\/1/.test(w.message))).toBe(true);
    expect((r.gstr1 as any).b2cs).toHaveLength(1);
  });

  it('warns when a discount after GST makes the value less than taxable + tax', () => {
    const i = inv('INV/2627/11/01', [taxed(10, 330, false)], REG);
    const r = buildGstReturn([{ ...i, discountAmount: 500, grandTotal: i.grandTotal - 500 }], BP, 11, 2026);
    expect(r.warnings.some(w => /less than taxable value/.test(w.message))).toBe(true);
  });

  it('writes one HSN list before May 2025', () => {
    const r = buildGstReturn([inv('INV/1', [taxed(1, 330, false)], cust(), { invoiceDate: '10/04/2025' })], BP, 4, 2025);
    expect((r.gstr1 as any).hsn.data).toHaveLength(1);
    expect(hsnCsv(r.hsnRows).split('\n')[1]).toMatch(/^1101,Shikharji Atta,KGS-KILOGRAMS,10,346.50,5,330.00/);
  });
});
