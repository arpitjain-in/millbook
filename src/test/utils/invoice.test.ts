/**
 * Invoice templates — customer details
 *
 * Every print layout should identify the customer by firm name and carry the
 * customer details from the snapshot, leaving out the ones not meant to print.
 */
import { describe, it, expect } from 'vitest';
import { buildThermalText, buildA4Html, buildA4HalfHtml, buildStatementCustomerHtml } from '../../utils/invoice';
import type { BusinessProfile, Customer, Invoice } from '../../types';

const BP: BusinessProfile = {
  name: 'Test Mills', address1: '1 Mill Road', city: 'Jaipur', state: 'Rajasthan',
  pinCode: '302001', gstin: '08AAAAA0000A1Z5', fssai: '12345678901234',
  mobile: '9000000000', gstEnabled: true,
};

const FULL_CUSTOMER: Customer = {
  id: 'CUST-042', name: 'Ramesh Kumar',
  firmName: 'Ramesh Kirana And General Provision Store',
  mobile: '9876543210', alternateMobile: '9123456780',
  address1: 'Shop 5, Gandhi Market', address2: 'Near Clock Tower',
  city: 'Jaipur', state: 'Rajasthan', pinCode: '302015',
  gstin: '08BBBBB1111B1Z5', fssai: '22222222222222',
  customerType: 'Retailer', creditLimit: 50000, paymentTerms: '30 Days',
  openingBalance: 0, createdOn: '01/01/2026', active: true,
};

const MINIMAL_CUSTOMER: Customer = {
  id: 'CUST-043', name: 'Sita Devi', mobile: '9876500000',
  address1: 'House 9', city: 'Ajmer', state: 'Rajasthan',
  customerType: 'Direct Consumer', creditLimit: 0, paymentTerms: 'Cash',
  openingBalance: 0, createdOn: '01/01/2026', active: true,
};

function makeInvoice(customer: Customer): Invoice {
  return {
    id: 'inv-1', invoiceNo: 'INV-2627-0001', invoiceDate: '01/11/2026', invoiceTime: '10:00',
    customerId: customer.id, customerSnapshot: customer, items: [],
    subtotal: 100, cgstTotal: 2.5, sgstTotal: 2.5, igstTotal: 0, totalGST: 5,
    roundOff: 0, grandTotal: 105, isInterState: false, paymentMode: 'Cash',
    amountInWords: 'One Hundred Five Rupees Only', financialYear: '2627', cancelled: false,
  };
}

const HTML_LAYOUTS = [
  ['A4', (inv: Invoice) => buildA4Html(inv, BP)],
  ['A4 half', (inv: Invoice) => buildA4HalfHtml(inv, BP)],
] as const;

describe.each(HTML_LAYOUTS)('%s customer details', (_label, build) => {
  it('shows the customer details', () => {
    const html = build(makeInvoice(FULL_CUSTOMER));
    for (const value of [
      FULL_CUSTOMER.firmName!, FULL_CUSTOMER.name, FULL_CUSTOMER.id, FULL_CUSTOMER.mobile,
      FULL_CUSTOMER.address1, FULL_CUSTOMER.address2!, FULL_CUSTOMER.city,
      FULL_CUSTOMER.pinCode!, FULL_CUSTOMER.gstin!,
    ]) {
      expect(html).toContain(value);
    }
  });

  it('leaves out alternate mobile, FSSAI, customer type and payment terms', () => {
    const html = build(makeInvoice(FULL_CUSTOMER));
    for (const value of [FULL_CUSTOMER.alternateMobile!, FULL_CUSTOMER.fssai!, FULL_CUSTOMER.customerType, FULL_CUSTOMER.paymentTerms]) {
      expect(html).not.toContain(value);
    }
  });

  it('puts the firm name before the contact person', () => {
    const html = build(makeInvoice(FULL_CUSTOMER));
    expect(html.indexOf(FULL_CUSTOMER.firmName!)).toBeLessThan(html.indexOf(FULL_CUSTOMER.name));
  });

  it('falls back to the customer name when there is no firm', () => {
    const html = build(makeInvoice(MINIMAL_CUSTOMER));
    expect(html).toContain(MINIMAL_CUSTOMER.name);
    expect(html).not.toContain('undefined');
  });

  it('escapes customer-entered text', () => {
    const html = build(makeInvoice({ ...FULL_CUSTOMER, firmName: 'A & B <Traders>' }));
    expect(html).toContain('A &amp; B &lt;Traders&gt;');
  });
});

describe('80mm thermal customer details', () => {
  it('wraps a long firm name instead of truncating it', () => {
    const text = buildThermalText(makeInvoice(FULL_CUSTOMER), BP);
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain('Ramesh Kirana And General');
    expect(flat).toContain('Provision Store');
    expect(text).not.toContain('Gene.');
  });

  it('shows the remaining customer details', () => {
    const text = buildThermalText(makeInvoice(FULL_CUSTOMER), BP);
    const flat = text.replace(/\s+/g, ' ');
    for (const value of ['CUST-042', 'Near Clock Tower', '302015']) {
      expect(flat).toContain(value);
    }
  });

  it('leaves out alternate mobile, FSSAI, customer type and payment terms', () => {
    const text = buildThermalText(makeInvoice(FULL_CUSTOMER), BP);
    for (const value of ['9123456780', '22222222222222', 'Retailer', '30 Days']) {
      expect(text).not.toContain(value);
    }
  });

  it('keeps customer lines within the 38-column paper width', () => {
    const text = buildThermalText(makeInvoice(FULL_CUSTOMER), BP);
    const start = text.indexOf('FIRM');
    const end = text.indexOf('I T E M S');
    for (const line of text.slice(start, end).split('\n')) {
      expect(line.length).toBeLessThanOrEqual(38);
    }
  });

  it('omits optional rows the customer does not have', () => {
    const text = buildThermalText(makeInvoice(MINIMAL_CUSTOMER), BP);
    expect(text).not.toContain('FIRM');
    expect(text).not.toContain('undefined');
  });
});

describe('ledger statement customer details', () => {
  it('puts GSTIN and customer ID in the right-hand column', () => {
    const html = buildStatementCustomerHtml(FULL_CUSTOMER);
    const rightColumn = html.indexOf('text-align:right');
    expect(html.indexOf(FULL_CUSTOMER.mobile)).toBeLessThan(rightColumn);
    expect(html.indexOf(FULL_CUSTOMER.gstin!)).toBeGreaterThan(rightColumn);
    expect(html.indexOf(FULL_CUSTOMER.id)).toBeGreaterThan(rightColumn);
  });

  it('shows the same details as the invoices', () => {
    const html = buildStatementCustomerHtml(FULL_CUSTOMER);
    for (const value of [
      FULL_CUSTOMER.firmName!, FULL_CUSTOMER.name, FULL_CUSTOMER.id, FULL_CUSTOMER.mobile,
      FULL_CUSTOMER.address1, FULL_CUSTOMER.address2!, FULL_CUSTOMER.city, FULL_CUSTOMER.state,
      FULL_CUSTOMER.pinCode!, FULL_CUSTOMER.gstin!,
    ]) {
      expect(html).toContain(value);
    }
    expect(html.indexOf(FULL_CUSTOMER.firmName!)).toBeLessThan(html.indexOf(FULL_CUSTOMER.name));
  });

  it('leaves out alternate mobile, FSSAI, customer type and payment terms', () => {
    const html = buildStatementCustomerHtml(FULL_CUSTOMER);
    for (const value of [FULL_CUSTOMER.alternateMobile!, FULL_CUSTOMER.fssai!, FULL_CUSTOMER.customerType, FULL_CUSTOMER.paymentTerms]) {
      expect(html).not.toContain(value);
    }
  });

  it('handles a customer with only the required details', () => {
    const html = buildStatementCustomerHtml(MINIMAL_CUSTOMER);
    expect(html).toContain(MINIMAL_CUSTOMER.name);
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('GSTIN');
  });

  it('escapes customer-entered text', () => {
    const html = buildStatementCustomerHtml({ ...FULL_CUSTOMER, firmName: 'A & B <Traders>' });
    expect(html).toContain('A &amp; B &lt;Traders&gt;');
  });
});
