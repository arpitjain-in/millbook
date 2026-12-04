/**
 * PaymentReceiptModal — receipt numbers
 *
 * A receipt for one payment is headed by that payment's number; a combined
 * receipt lists the number of each payment on its own row.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import PaymentReceiptModal from '../../components/Customers/PaymentReceiptModal';
import type { Customer } from '../../types';

const CUSTOMER: Customer = {
  id: 'CUST-001', name: 'Ramesh Kumar', mobile: '9876543210',
  address1: '5 Gandhi Mkt', city: 'Jaipur', state: 'Rajasthan',
  customerType: 'Retailer', creditLimit: 0, paymentTerms: 'Cash',
  openingBalance: 0, createdOn: '01/01/2026', active: true,
};

function payment(id: string, amount: number) {
  return {
    id, customerId: CUSTOMER.id, date: '01/11/2026', time: '10:00',
    amount, mode: 'Cash' as const, balanceAfter: 0,
  };
}

function renderModal(payments: ReturnType<typeof payment>[]) {
  render(
    <PaymentReceiptModal
      customer={CUSTOMER}
      businessProfile={null}
      payments={payments}
      openingBalance={1000}
      onClose={vi.fn()}
    />,
  );
}

describe('PaymentReceiptModal receipt numbers', () => {
  it('heads a single-payment receipt with its receipt number', () => {
    renderModal([payment('REC-0012', 500)]);
    expect(screen.getByText('Receipt No: REC-0012')).toBeTruthy();
  });

  it('shows each payment number on a combined receipt', () => {
    renderModal([payment('REC-0012', 500), payment('REC-0015', 300)]);
    expect(screen.getByText('REC-0012')).toBeTruthy();
    expect(screen.getByText('REC-0015')).toBeTruthy();
    expect(screen.queryByText(/Receipt No:/)).toBeNull();
  });
});
