-- Purchase bills from suppliers, used for input tax credit (GSTR-3B Table 4).
create table if not exists purchase_bills (
  id              uuid primary key default uuid_generate_v4(),
  org_id          uuid not null references organizations (id) on delete cascade,
  supplier_name   text not null,
  supplier_gstin  text,
  supplier_state  text not null,
  bill_no         text not null,
  bill_date       date not null,
  is_inter_state  boolean not null default false,
  items           jsonb not null default '[]',   -- PurchaseItem[]
  taxable_total   numeric(14, 2) not null default 0,
  cgst_total      numeric(14, 2) not null default 0,
  sgst_total      numeric(14, 2) not null default 0,
  igst_total      numeric(14, 2) not null default 0,
  other_charges   numeric(14, 2) not null default 0,
  round_off       numeric(8, 2)  not null default 0,
  total_amount    numeric(14, 2) not null default 0,
  itc_eligible    boolean not null default true,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_purchase_bills_org_date on purchase_bills (org_id, bill_date desc);
create unique index if not exists uq_purchase_bills_supplier_bill
  on purchase_bills (org_id, lower(coalesce(supplier_gstin, supplier_name)), lower(bill_no), bill_date);

create trigger trg_purchase_bills_updated_at
  before update on purchase_bills
  for each row execute procedure fn_set_updated_at();

-- Same as proforma_invoices / salary tables: the app uses a fixed org.
alter table purchase_bills disable row level security;
