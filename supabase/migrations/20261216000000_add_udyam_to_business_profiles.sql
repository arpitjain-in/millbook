-- MSME Udyam Registration Number, printed on invoices and customer ledger
alter table business_profiles add column if not exists udyam text;
