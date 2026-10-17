-- ============================================================
--  DEV ONLY – repair a database whose tables were copied with
--  DBeaver's data transfer.
--
--  A table copy brings columns and rows but not the things the
--  app relies on around them: primary keys, unique constraints,
--  foreign keys, column defaults, indexes and triggers. Without
--  them:
--    • invoices can't embed invoice_items (PGRST200 – needs FK)
--    • upserts fail (onConflict needs a PK / unique constraint)
--    • inserts fail (id / created_at defaults missing)
--
--  This script adds whatever is missing, as defined in
--  supabase/migrations/. It is safe to re-run: every step first
--  checks whether the object already exists, and a step that
--  fails is logged instead of stopping the script.
--
--  Not included: foreign keys to auth.users (dev has different
--  users), RLS policies, and the enum types.
--
--  Run the whole file as a script (DBeaver: Alt+X). The last
--  statement lists what was added and what failed.
-- ============================================================

create schema if not exists _dev_repair;

create table if not exists _dev_repair.log (
  step   bigint generated always as identity,
  what   text,
  result text
);
truncate _dev_repair.log;

-- ─── Helpers ─────────────────────────────────────────────────────────────────

create or replace function _dev_repair.run(p_what text, p_sql text)
returns void language plpgsql as $$
begin
  execute p_sql;
  insert into _dev_repair.log (what, result) values (p_what, 'added');
exception when others then
  insert into _dev_repair.log (what, result) values (p_what, 'FAILED: ' || sqlerrm);
end;
$$;

create or replace function _dev_repair.skip(p_what text, p_tbl text)
returns boolean language plpgsql as $$
begin
  if to_regclass('public.' || quote_ident(p_tbl)) is null then
    insert into _dev_repair.log (what, result) values (p_what, 'FAILED: table does not exist');
    return true;
  end if;
  return false;
end;
$$;

create or replace function _dev_repair.pk(p_tbl text, p_cols text)
returns void language plpgsql as $$
declare
  v_what text := format('primary key %s (%s)', p_tbl, p_cols);
begin
  if _dev_repair.skip(v_what, p_tbl) then return; end if;
  if exists (select 1 from pg_constraint
             where conrelid = ('public.' || quote_ident(p_tbl))::regclass and contype = 'p') then
    insert into _dev_repair.log (what, result) values (v_what, 'already present');
    return;
  end if;
  perform _dev_repair.run(v_what, format('alter table public.%I add primary key (%s)', p_tbl, p_cols));
end;
$$;

create or replace function _dev_repair.uq(p_tbl text, p_cols text)
returns void language plpgsql as $$
declare
  v_what text := format('unique %s (%s)', p_tbl, p_cols);
  v_rel  regclass;
begin
  if _dev_repair.skip(v_what, p_tbl) then return; end if;
  v_rel := ('public.' || quote_ident(p_tbl))::regclass;
  if exists (
    select 1 from pg_index i
    where i.indrelid = v_rel and i.indisunique and i.indpred is null
      and (select array_agg(a.attname::text order by a.attname::text)
           from pg_attribute a
           where a.attrelid = i.indrelid and a.attnum = any (i.indkey::int2[]))
        = (select array_agg(trim(x) order by trim(x))
           from unnest(string_to_array(p_cols, ',')) x)
  ) then
    insert into _dev_repair.log (what, result) values (v_what, 'already present');
    return;
  end if;
  perform _dev_repair.run(v_what, format('alter table public.%I add unique (%s)', p_tbl, p_cols));
end;
$$;

create or replace function _dev_repair.fk(
  p_tbl text, p_col text, p_ref_tbl text, p_ref_col text, p_on_delete text default ''
)
returns void language plpgsql as $$
declare
  v_what text := format('foreign key %s.%s -> %s.%s', p_tbl, p_col, p_ref_tbl, p_ref_col);
  v_rel  regclass;
begin
  if _dev_repair.skip(v_what, p_tbl) or _dev_repair.skip(v_what, p_ref_tbl) then return; end if;
  v_rel := ('public.' || quote_ident(p_tbl))::regclass;
  -- Match on columns, not name: a second FK over the same column would make
  -- PostgREST embeds ambiguous.
  if exists (
    select 1 from pg_constraint c
    where c.contype = 'f' and c.conrelid = v_rel
      and c.confrelid = ('public.' || quote_ident(p_ref_tbl))::regclass
      and c.conkey = array[(select attnum from pg_attribute
                            where attrelid = v_rel and attname = p_col)]
  ) then
    insert into _dev_repair.log (what, result) values (v_what, 'already present');
    return;
  end if;
  perform _dev_repair.run(v_what, format(
    'alter table public.%I add constraint %I foreign key (%I) references public.%I (%I) %s',
    p_tbl, p_tbl || '_' || p_col || '_fkey', p_col, p_ref_tbl, p_ref_col, p_on_delete));
end;
$$;

-- Sets a default only where the column has none, so nothing is overwritten.
create or replace function _dev_repair.dflt(p_tbl text, p_expr text, variadic p_cols text[])
returns void language plpgsql as $$
declare
  v_col  text;
  v_what text;
  v_rel  regclass;
begin
  foreach v_col in array p_cols loop
    v_what := format('default %s.%s = %s', p_tbl, v_col, p_expr);
    if _dev_repair.skip(v_what, p_tbl) then return; end if;
    v_rel := ('public.' || quote_ident(p_tbl))::regclass;
    if exists (
      select 1 from pg_attrdef d
      join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      where d.adrelid = v_rel and a.attname = v_col
    ) then
      insert into _dev_repair.log (what, result) values (v_what, 'already present');
    else
      perform _dev_repair.run(v_what, format(
        'alter table public.%I alter column %I set default %s', p_tbl, v_col, p_expr));
    end if;
  end loop;
end;
$$;

create or replace function _dev_repair.idx(p_name text, p_tbl text, p_def text)
returns void language plpgsql as $$
declare
  v_what text := format('index %s', p_name);
begin
  if _dev_repair.skip(v_what, p_tbl) then return; end if;
  if to_regclass('public.' || quote_ident(p_name)) is not null then
    insert into _dev_repair.log (what, result) values (v_what, 'already present');
    return;
  end if;
  perform _dev_repair.run(v_what, format('create index %I on public.%I %s', p_name, p_tbl, p_def));
end;
$$;

create or replace function _dev_repair.trg(p_tbl text)
returns void language plpgsql as $$
declare
  v_name text := 'trg_' || p_tbl || '_updated_at';
  v_what text := format('trigger %s', v_name);
begin
  if _dev_repair.skip(v_what, p_tbl) then return; end if;
  if exists (select 1 from pg_trigger
             where tgrelid = ('public.' || quote_ident(p_tbl))::regclass and tgname = v_name) then
    insert into _dev_repair.log (what, result) values (v_what, 'already present');
    return;
  end if;
  perform _dev_repair.run(v_what, format(
    'create trigger %I before update on public.%I for each row execute procedure fn_set_updated_at()',
    v_name, p_tbl));
end;
$$;

-- ─── Extensions + trigger function ───────────────────────────────────────────

create extension if not exists pg_trgm;

create or replace function fn_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ─── Primary keys ────────────────────────────────────────────────────────────

do $$
begin
  perform _dev_repair.pk('organizations',            'id');
  perform _dev_repair.pk('org_members',              'org_id, user_id');
  perform _dev_repair.pk('packaging_materials',      'id');
  perform _dev_repair.pk('product_skus',             'id');
  perform _dev_repair.pk('raw_materials',            'id');
  perform _dev_repair.pk('business_profiles',        'id');
  perform _dev_repair.pk('customers',                'id, org_id');
  perform _dev_repair.pk('invoices',                 'id');
  perform _dev_repair.pk('invoice_items',            'id');
  perform _dev_repair.pk('payment_receipts',         'id, org_id');
  perform _dev_repair.pk('packaging_entries',        'id');
  perform _dev_repair.pk('production_logs',          'id');
  perform _dev_repair.pk('stock_transactions',       'id');
  perform _dev_repair.pk('ready_stock_transactions', 'id');
  perform _dev_repair.pk('price_list',               'org_id, sku_id');
  perform _dev_repair.pk('reorder_levels',           'org_id, category, item_id');
  perform _dev_repair.pk('raw_material_stock',       'org_id, material_id');
  perform _dev_repair.pk('packaging_stock',          'org_id, material_id');
  perform _dev_repair.pk('ready_stock',              'org_id, sku_id');
  perform _dev_repair.pk('expenses',                 'id');
  perform _dev_repair.pk('employees',                'id');
  perform _dev_repair.pk('employee_leaves',          'id');
  perform _dev_repair.pk('employee_advances',        'id');
  perform _dev_repair.pk('salary_records',           'id');
  perform _dev_repair.pk('proforma_invoices',        'id');
end;
$$;

-- ─── Unique constraints (upsert targets) ─────────────────────────────────────

do $$
begin
  perform _dev_repair.uq('business_profiles', 'org_id');
  perform _dev_repair.uq('invoices',          'org_id, invoice_no');
  perform _dev_repair.uq('salary_records',    'employee_id, month');
  perform _dev_repair.uq('proforma_invoices', 'org_id, proforma_no');
end;
$$;

-- ─── Foreign keys ────────────────────────────────────────────────────────────

do $$
declare
  t text;
begin
  -- The one the app's invoice queries depend on: select('*, invoice_items(*)')
  perform _dev_repair.fk('invoice_items', 'invoice_id', 'invoices', 'id', 'on delete cascade');

  foreach t in array array[
    'org_members', 'packaging_materials', 'product_skus', 'raw_materials',
    'business_profiles', 'customers', 'invoices', 'payment_receipts',
    'packaging_entries', 'production_logs', 'stock_transactions',
    'ready_stock_transactions', 'price_list', 'reorder_levels',
    'raw_material_stock', 'packaging_stock', 'ready_stock', 'proforma_invoices'
  ] loop
    perform _dev_repair.fk(t, 'org_id', 'organizations', 'id', 'on delete cascade');
  end loop;

  perform _dev_repair.fk('product_skus',             'packaging_id', 'packaging_materials', 'id');
  perform _dev_repair.fk('invoice_items',            'sku_id',       'product_skus',        'id');
  perform _dev_repair.fk('packaging_entries',        'material_id',  'packaging_materials', 'id');
  perform _dev_repair.fk('ready_stock_transactions', 'sku_id',       'product_skus',        'id');
  perform _dev_repair.fk('price_list',               'sku_id',       'product_skus',        'id');
  perform _dev_repair.fk('raw_material_stock',       'material_id',  'raw_materials',       'id');
  perform _dev_repair.fk('packaging_stock',          'material_id',  'packaging_materials', 'id');
  perform _dev_repair.fk('ready_stock',              'sku_id',       'product_skus',        'id');
  perform _dev_repair.fk('employee_leaves',   'employee_id', 'employees', 'id', 'on delete cascade');
  perform _dev_repair.fk('employee_advances', 'employee_id', 'employees', 'id', 'on delete cascade');
  perform _dev_repair.fk('salary_records',    'employee_id', 'employees', 'id', 'on delete cascade');
end;
$$;

-- ─── Column defaults ─────────────────────────────────────────────────────────

do $$
declare
  t text;
begin
  -- uuid ids
  foreach t in array array[
    'organizations', 'business_profiles', 'invoices', 'invoice_items',
    'packaging_entries', 'production_logs', 'stock_transactions',
    'ready_stock_transactions', 'expenses', 'employees', 'employee_leaves',
    'employee_advances', 'salary_records', 'proforma_invoices'
  ] loop
    perform _dev_repair.dflt(t, 'gen_random_uuid()', 'id');
  end loop;

  -- created_at
  foreach t in array array[
    'organizations', 'packaging_materials', 'product_skus', 'business_profiles',
    'customers', 'invoices', 'payment_receipts', 'packaging_entries',
    'production_logs', 'stock_transactions', 'ready_stock_transactions',
    'expenses', 'employees', 'employee_leaves', 'employee_advances',
    'salary_records', 'proforma_invoices'
  ] loop
    perform _dev_repair.dflt(t, 'now()', 'created_at');
  end loop;

  -- updated_at
  foreach t in array array[
    'organizations', 'business_profiles', 'customers', 'price_list',
    'reorder_levels', 'raw_material_stock', 'packaging_stock', 'ready_stock',
    'expenses', 'salary_records'
  ] loop
    perform _dev_repair.dflt(t, 'now()', 'updated_at');
  end loop;

  -- metadata
  foreach t in array array[
    'packaging_materials', 'product_skus', 'business_profiles', 'customers',
    'invoices', 'invoice_items', 'payment_receipts', 'packaging_entries',
    'production_logs', 'stock_transactions', 'ready_stock_transactions', 'price_list'
  ] loop
    perform _dev_repair.dflt(t, '''{}''', 'metadata');
  end loop;

  perform _dev_repair.dflt('org_members',         '''owner''', 'role');
  perform _dev_repair.dflt('org_members',         'now()',     'joined_at');
  perform _dev_repair.dflt('packaging_materials', '''{}''',    'used_for');
  perform _dev_repair.dflt('packaging_materials', 'true',      'active');
  perform _dev_repair.dflt('product_skus',        'true',      'active');
  perform _dev_repair.dflt('business_profiles',   'true',      'gst_enabled');
  perform _dev_repair.dflt('customers',           '0',         'credit_limit', 'opening_balance');
  perform _dev_repair.dflt('customers',           'true',      'active');
  perform _dev_repair.dflt('invoices',            '0',
    'cgst_total', 'sgst_total', 'igst_total', 'total_gst', 'round_off');
  perform _dev_repair.dflt('invoices',            'false',     'is_inter_state', 'cancelled');
  perform _dev_repair.dflt('invoice_items',       '0',         'cgst', 'sgst', 'igst');
  perform _dev_repair.dflt('reorder_levels',      '0',         'level');
  perform _dev_repair.dflt('raw_material_stock',  '0',         'quantity');
  perform _dev_repair.dflt('packaging_stock',     '0',         'quantity');
  perform _dev_repair.dflt('ready_stock',         '0',         'quantity');
  perform _dev_repair.dflt('employees',           '''''',      'role');
  perform _dev_repair.dflt('employees',           '0',         'monthly_salary');
  perform _dev_repair.dflt('employees',           'true',      'is_active');
  perform _dev_repair.dflt('employee_leaves',     'false',     'is_half_day');
  perform _dev_repair.dflt('employee_leaves',     '''''',      'notes');
  perform _dev_repair.dflt('employee_advances',   '''''',      'notes');
  perform _dev_repair.dflt('salary_records',      '0',
    'gross_salary', 'working_days', 'leave_days', 'leave_deduction',
    'advance_deducted', 'bonus_amount', 'net_payable', 'amount_paid');
  perform _dev_repair.dflt('salary_records',      '''''',      'notes');
  perform _dev_repair.dflt('proforma_invoices',   '''[]''',    'items');
  perform _dev_repair.dflt('proforma_invoices',   '0',
    'cgst_total', 'sgst_total', 'igst_total', 'total_gst', 'round_off');
  perform _dev_repair.dflt('proforma_invoices',   'false',     'is_inter_state');
end;
$$;

-- ─── updated_at triggers ─────────────────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array[
    'business_profiles', 'customers', 'price_list', 'reorder_levels',
    'raw_material_stock', 'packaging_stock', 'ready_stock', 'expenses'
  ] loop
    perform _dev_repair.trg(t);
  end loop;
end;
$$;

-- ─── Indexes ─────────────────────────────────────────────────────────────────

do $$
begin
  perform _dev_repair.idx('idx_org_members_user_id',        'org_members',         '(user_id)');
  perform _dev_repair.idx('idx_packaging_materials_org_id', 'packaging_materials', '(org_id)');
  perform _dev_repair.idx('idx_product_skus_org_id',        'product_skus',        '(org_id)');
  perform _dev_repair.idx('idx_product_skus_product_id',    'product_skus',        '(product_id)');

  perform _dev_repair.idx('idx_customers_org_id', 'customers', '(org_id)');
  perform _dev_repair.idx('idx_customers_active', 'customers',
    '(org_id) where active = true and deleted_at is null');
  perform _dev_repair.idx('idx_customers_name_trgm',      'customers', 'using gin (name gin_trgm_ops)');
  perform _dev_repair.idx('idx_customers_firm_name_trgm', 'customers',
    'using gin (firm_name gin_trgm_ops) where firm_name is not null');
  perform _dev_repair.idx('idx_customers_mobile_gin',     'customers', 'using gin (mobile gin_trgm_ops)');

  perform _dev_repair.idx('idx_invoices_org_id',         'invoices', '(org_id)');
  perform _dev_repair.idx('idx_invoices_customer_id',    'invoices', '(org_id, customer_id)');
  perform _dev_repair.idx('idx_invoices_invoice_date',   'invoices', '(org_id, invoice_date desc)');
  perform _dev_repair.idx('idx_invoices_financial_year', 'invoices', '(org_id, financial_year)');
  perform _dev_repair.idx('idx_invoices_active',         'invoices',
    '(org_id, invoice_date desc) where cancelled = false');

  perform _dev_repair.idx('idx_invoice_items_invoice_id', 'invoice_items', '(invoice_id)');
  perform _dev_repair.idx('idx_invoice_items_sku_id',     'invoice_items', '(sku_id)');

  perform _dev_repair.idx('idx_payment_receipts_org_id',      'payment_receipts', '(org_id)');
  perform _dev_repair.idx('idx_payment_receipts_customer_id', 'payment_receipts', '(org_id, customer_id)');
  perform _dev_repair.idx('idx_payment_receipts_date',        'payment_receipts', '(org_id, date desc)');

  perform _dev_repair.idx('idx_packaging_entries_org_id',      'packaging_entries', '(org_id)');
  perform _dev_repair.idx('idx_packaging_entries_material_id', 'packaging_entries', '(org_id, material_id)');
  perform _dev_repair.idx('idx_packaging_entries_date',        'packaging_entries', '(org_id, date desc)');

  perform _dev_repair.idx('idx_production_logs_org_id', 'production_logs', '(org_id)');
  perform _dev_repair.idx('idx_production_logs_date',   'production_logs', '(org_id, date desc)');

  perform _dev_repair.idx('idx_stock_tx_org_id',  'stock_transactions', '(org_id)');
  perform _dev_repair.idx('idx_stock_tx_item_id', 'stock_transactions', '(org_id, item_id)');
  perform _dev_repair.idx('idx_stock_tx_date',    'stock_transactions', '(org_id, date desc)');

  perform _dev_repair.idx('idx_ready_stock_tx_org_id', 'ready_stock_transactions', '(org_id)');
  perform _dev_repair.idx('idx_ready_stock_tx_sku_id', 'ready_stock_transactions', '(org_id, sku_id)');
  perform _dev_repair.idx('idx_ready_stock_tx_date',   'ready_stock_transactions', '(org_id, date desc)');

  perform _dev_repair.idx('idx_price_list_org_id',     'price_list',     '(org_id)');
  perform _dev_repair.idx('idx_reorder_levels_org_id', 'reorder_levels', '(org_id)');

  perform _dev_repair.idx('idx_expenses_org_id',      'expenses', '(org_id)');
  perform _dev_repair.idx('idx_expenses_org_id_date', 'expenses', '(org_id, date desc)');

  perform _dev_repair.idx('idx_proforma_invoices_org_id',      'proforma_invoices', '(org_id)');
  perform _dev_repair.idx('idx_proforma_invoices_customer_id', 'proforma_invoices', '(org_id, customer_id)');
end;
$$;

-- ─── Make PostgREST pick up the new relationships ────────────────────────────

notify pgrst, 'reload schema';

-- ─── Report ──────────────────────────────────────────────────────────────────
-- Everything that was added or failed (steps that were already in place are
-- hidden). When done:  drop schema _dev_repair cascade;

select step, what, result
from _dev_repair.log
where result <> 'already present'
order by (result like 'FAILED%') desc, step;
