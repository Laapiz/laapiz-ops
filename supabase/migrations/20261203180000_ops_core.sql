-- Laapiz Ops: multi-channel inventory, orders and profit.
-- All tables are prefixed ops_ so this schema can also sit beside other apps'
-- tables in a shared Supabase project without clashing.

-- Team membership: only signed-in users listed here can see or change anything.
create table if not exists public.ops_team (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner','staff')),
  created_at timestamptz not null default now()
);

create or replace function public.ops_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.ops_team where user_id = auth.uid());
$$;

-- Sales channels. Credentials live in server environment variables, never here.
create table if not exists public.ops_channels (
  id text primary key check (id in ('temu','amazon','ebay','tiktok','shopify')),
  name text not null,
  enabled boolean not null default false,
  status text not null default 'not_connected' check (status in ('not_connected','connected','error')),
  settings jsonb not null default '{}'::jsonb,
  default_fee_percent numeric(6,3) not null default 0,
  default_fixed_fee numeric(12,2) not null default 0,
  last_order_sync_at timestamptz,
  last_stock_push_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);

insert into public.ops_channels (id, name, default_fee_percent) values
  ('temu','Temu',0),
  ('amazon','Amazon',15),
  ('ebay','eBay',12.8),
  ('tiktok','TikTok Shop',9),
  ('shopify','Shopify',2)
on conflict (id) do nothing;

-- Master products: one row per SKU you physically hold.
create table if not exists public.ops_products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique,
  title text not null default '',
  barcode text,
  brand text not null default '',
  image_url text,
  avg_cost numeric(12,4) not null default 0,
  stock_on_hand integer not null default 0,
  reorder_level integer not null default 0,
  sourcing_product_id uuid,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ops_products_barcode_idx on public.ops_products (barcode);

-- How each product is listed on each channel.
create table if not exists public.ops_listings (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.ops_products(id) on delete cascade,
  channel_id text not null references public.ops_channels(id),
  external_sku text not null,
  external_id text,
  units_per_listing integer not null default 1 check (units_per_listing > 0),
  -- merchant = you pick, pack and ship (FBM, eBay, Shopify...); channel = the channel ships from its own stock (FBA)
  fulfilment text not null default 'merchant' check (fulfilment in ('merchant','channel')),
  price numeric(12,2),
  fee_percent numeric(6,3),
  fixed_fee numeric(12,2),
  active boolean not null default true,
  last_pushed_qty integer,
  last_pushed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel_id, external_sku)
);
create index if not exists ops_listings_product_idx on public.ops_listings (product_id);

-- Every stock change, so the stock figure can always be explained.
create table if not exists public.ops_stock_movements (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.ops_products(id) on delete cascade,
  qty_change integer not null check (qty_change <> 0),
  reason text not null check (reason in ('purchase','sale','adjustment','return','cancel')),
  unit_cost numeric(12,4),
  ref_type text,
  ref_id uuid,
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists ops_movements_product_idx on public.ops_stock_movements (product_id, created_at desc);

-- Keep stock_on_hand and the weighted average cost in step with movements.
create or replace function public.ops_apply_movement()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  cur_stock integer;
  cur_cost numeric;
begin
  select stock_on_hand, avg_cost into cur_stock, cur_cost
    from public.ops_products where id = new.product_id for update;
  if new.reason = 'purchase' and new.qty_change > 0 and new.unit_cost is not null then
    update public.ops_products
       set avg_cost = case when greatest(cur_stock,0) + new.qty_change = 0 then new.unit_cost
                           else (greatest(cur_stock,0) * cur_cost + new.qty_change * new.unit_cost)
                                / (greatest(cur_stock,0) + new.qty_change) end,
           stock_on_hand = cur_stock + new.qty_change,
           updated_at = now()
     where id = new.product_id;
  else
    update public.ops_products
       set stock_on_hand = cur_stock + new.qty_change, updated_at = now()
     where id = new.product_id;
  end if;
  return new;
end $$;

drop trigger if exists ops_apply_movement on public.ops_stock_movements;
create trigger ops_apply_movement after insert on public.ops_stock_movements
  for each row execute function public.ops_apply_movement();

-- Suppliers you buy stock from.
create table if not exists public.ops_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  email text,
  phone text,
  website text,
  lead_days integer,
  notes text not null default '',
  created_at timestamptz not null default now()
);

-- Supplier invoices uploaded to restock.
create table if not exists public.ops_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references public.ops_suppliers(id) on delete set null,
  supplier_name text not null default '',
  invoice_number text not null default '',
  invoice_date date,
  file_path text,
  file_name text not null default '',
  status text not null default 'uploaded' check (status in ('uploaded','extracted','posted','failed')),
  currency text not null default 'GBP',
  subtotal numeric(12,2),
  vat numeric(12,2),
  total numeric(12,2),
  shipping numeric(12,2) not null default 0,
  message text not null default '',
  posted_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.ops_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.ops_invoices(id) on delete cascade,
  position integer not null default 0,
  description text not null default '',
  supplier_code text,
  barcode text,
  qty integer not null default 0,
  unit_cost numeric(12,4) not null default 0,
  product_id uuid references public.ops_products(id) on delete set null,
  create_product boolean not null default false,
  skip boolean not null default false
);
create index if not exists ops_invoice_lines_invoice_idx on public.ops_invoice_lines (invoice_id, position);

-- Orders from every channel in one place.
create table if not exists public.ops_orders (
  id uuid primary key default gen_random_uuid(),
  channel_id text not null references public.ops_channels(id),
  external_order_id text not null,
  status text not null default 'new' check (status in ('new','processing','shipped','cancelled','refunded')),
  fulfilment text not null default 'merchant' check (fulfilment in ('merchant','channel')),
  ordered_at timestamptz not null default now(),
  buyer_name text not null default '',
  ship_to jsonb not null default '{}'::jsonb,
  currency text not null default 'GBP',
  items_total numeric(12,2) not null default 0,
  shipping_paid numeric(12,2) not null default 0,
  channel_fees numeric(12,2),
  shipping_cost numeric(12,2),
  carrier text,
  tracking_number text,
  shipped_at timestamptz,
  ship_by timestamptz,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel_id, external_order_id)
);
create index if not exists ops_orders_status_idx on public.ops_orders (status, ordered_at desc);

create table if not exists public.ops_order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ops_orders(id) on delete cascade,
  listing_id uuid references public.ops_listings(id) on delete set null,
  product_id uuid references public.ops_products(id) on delete set null,
  external_sku text not null default '',
  title text not null default '',
  qty integer not null check (qty > 0),
  unit_price numeric(12,2) not null default 0,
  unit_cost numeric(12,4),
  stock_deducted boolean not null default false
);
create index if not exists ops_order_lines_order_idx on public.ops_order_lines (order_id);

-- Row level security: members only.
do $$
declare t text;
begin
  foreach t in array array['ops_team','ops_channels','ops_suppliers','ops_products','ops_listings','ops_stock_movements',
                           'ops_invoices','ops_invoice_lines','ops_orders','ops_order_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists ops_members_all on public.%I', t);
    execute format('create policy ops_members_all on public.%I for all to authenticated using (public.ops_is_member()) with check (public.ops_is_member())', t);
  end loop;
end $$;

-- Private bucket for invoice files.
insert into storage.buckets (id, name, public) values ('ops-invoices','ops-invoices', false)
on conflict (id) do nothing;

drop policy if exists ops_invoices_files on storage.objects;
create policy ops_invoices_files on storage.objects for all to authenticated
  using (bucket_id = 'ops-invoices' and public.ops_is_member())
  with check (bucket_id = 'ops-invoices' and public.ops_is_member());

-- The first account to sign up becomes the owner. Everyone after that must be
-- added to ops_team by a member before they can see anything.
create or replace function public.ops_first_user_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.ops_team) then
    insert into public.ops_team (user_id, role) values (new.id, 'owner');
  end if;
  return new;
end $$;

drop trigger if exists ops_first_user_owner on auth.users;
create trigger ops_first_user_owner after insert on auth.users
  for each row execute function public.ops_first_user_owner();

revoke execute on function public.ops_first_user_owner() from public, anon, authenticated;
revoke execute on function public.ops_apply_movement() from public, anon, authenticated;

-- Add an invoice's lines to stock in one transaction. Delivery is spread over
-- the lines by value so stock is valued at landed cost. Runs with the caller's
-- permissions, so row level security still applies.
create or replace function public.ops_post_invoice(p_invoice uuid)
returns integer language plpgsql set search_path = public as $$
declare
  inv public.ops_invoices%rowtype;
  l record;
  goods numeric;
  pid uuid;
  sku_base text;
  units integer := 0;
begin
  select * into inv from public.ops_invoices where id = p_invoice for update;
  if not found then raise exception 'Invoice not found'; end if;
  if inv.status = 'posted' then raise exception 'This invoice has already been added to stock'; end if;

  select coalesce(sum(qty * unit_cost), 0) into goods
    from public.ops_invoice_lines where invoice_id = p_invoice and not skip and qty > 0;

  for l in select * from public.ops_invoice_lines
            where invoice_id = p_invoice and not skip and qty > 0 order by position loop
    pid := l.product_id;
    if pid is null then
      if not l.create_product then
        raise exception 'Match or create a product for line %: %', l.position + 1, l.description;
      end if;
      sku_base := coalesce(nullif(trim(l.supplier_code), ''), nullif(trim(l.barcode), ''),
                           'INV-' || coalesce(nullif(inv.invoice_number, ''), left(p_invoice::text, 6)) || '-' || (l.position + 1));
      select id into pid from public.ops_products where sku = sku_base;
      if pid is null then
        insert into public.ops_products (sku, title, barcode) values (sku_base, l.description, nullif(trim(l.barcode), ''))
          returning id into pid;
      end if;
      update public.ops_invoice_lines set product_id = pid, create_product = false where id = l.id;
    end if;

    insert into public.ops_stock_movements (product_id, qty_change, reason, unit_cost, ref_type, ref_id, note)
    values (pid, l.qty, 'purchase',
            round(l.unit_cost + case when goods > 0 then coalesce(inv.shipping, 0) * (l.qty * l.unit_cost) / goods / l.qty else 0 end, 4),
            'invoice', p_invoice, trim(inv.supplier_name || ' ' || inv.invoice_number));
    units := units + l.qty;
  end loop;

  if units = 0 then raise exception 'No lines to add. Add at least one line with a quantity'; end if;
  update public.ops_invoices set status = 'posted', posted_at = now() where id = p_invoice;
  return units;
end $$;

revoke execute on function public.ops_post_invoice(uuid) from public, anon;
grant execute on function public.ops_post_invoice(uuid) to authenticated;

-- Save an order from any channel (new or updated). Lines are matched to
-- products through ops_listings by channel SKU. For orders you ship yourself,
-- stock is taken once when the order first arrives and given back if it is
-- cancelled. Orders the channel ships (Amazon FBA) never touch your stock.
--
-- p: {channel_id, external_order_id, status, fulfilment, ordered_at, buyer_name,
--     ship_to, currency, items_total, shipping_paid, channel_fees, ship_by, raw,
--     lines: [{external_sku, title, qty, unit_price}]}
create or replace function public.ops_import_order(p jsonb)
returns uuid language plpgsql set search_path = public as $$
declare
  oid uuid;
  prev_status text;
  new_status text := coalesce(p->>'status', 'new');
  li jsonb;
  lst record;
  ln record;
begin
  select id, status into oid, prev_status from public.ops_orders
   where channel_id = p->>'channel_id' and external_order_id = p->>'external_order_id' for update;

  if oid is null then
    insert into public.ops_orders (channel_id, external_order_id, status, fulfilment, ordered_at, buyer_name, ship_to,
                                   currency, items_total, shipping_paid, channel_fees, ship_by, raw)
    values (p->>'channel_id', p->>'external_order_id', new_status, coalesce(p->>'fulfilment', 'merchant'),
            coalesce((p->>'ordered_at')::timestamptz, now()), coalesce(p->>'buyer_name', ''), coalesce(p->'ship_to', '{}'),
            coalesce(p->>'currency', 'GBP'), coalesce((p->>'items_total')::numeric, 0), coalesce((p->>'shipping_paid')::numeric, 0),
            (p->>'channel_fees')::numeric, (p->>'ship_by')::timestamptz, coalesce(p->'raw', '{}'))
    returning id into oid;

    for li in select * from jsonb_array_elements(coalesce(p->'lines', '[]')) loop
      select l.id, l.product_id, l.units_per_listing, l.fulfilment, pr.avg_cost into lst
        from public.ops_listings l join public.ops_products pr on pr.id = l.product_id
       where l.channel_id = p->>'channel_id' and l.external_sku = li->>'external_sku';
      insert into public.ops_order_lines (order_id, listing_id, product_id, external_sku, title, qty, unit_price, unit_cost)
      values (oid, lst.id, lst.product_id, coalesce(li->>'external_sku', ''), coalesce(li->>'title', ''),
              greatest(coalesce((li->>'qty')::int, 1), 1), coalesce((li->>'unit_price')::numeric, 0),
              lst.avg_cost * coalesce(lst.units_per_listing, 1));
    end loop;
  else
    update public.ops_orders set
      status = case when status = 'shipped' and new_status in ('new','processing') then status else new_status end,
      buyer_name = coalesce(nullif(p->>'buyer_name', ''), buyer_name),
      ship_to = coalesce(p->'ship_to', ship_to),
      channel_fees = coalesce((p->>'channel_fees')::numeric, channel_fees),
      raw = coalesce(p->'raw', raw),
      updated_at = now()
    where id = oid;
  end if;

  -- Take stock for open self-shipped orders, once.
  if coalesce(p->>'fulfilment', 'merchant') = 'merchant' and new_status not in ('cancelled','refunded') then
    for ln in select ol.id, ol.product_id, ol.qty * coalesce(l.units_per_listing, 1) as units
                from public.ops_order_lines ol left join public.ops_listings l on l.id = ol.listing_id
               where ol.order_id = oid and ol.product_id is not null and not ol.stock_deducted loop
      insert into public.ops_stock_movements (product_id, qty_change, reason, ref_type, ref_id, note)
      values (ln.product_id, -ln.units, 'sale', 'order', oid, (p->>'channel_id') || ' ' || (p->>'external_order_id'));
      update public.ops_order_lines set stock_deducted = true where id = ln.id;
    end loop;
  end if;

  -- Give stock back when an order is cancelled before it ships.
  if new_status = 'cancelled' and coalesce(prev_status, '') <> 'cancelled' and coalesce(prev_status, '') <> 'shipped' then
    for ln in select ol.id, ol.product_id, ol.qty * coalesce(l.units_per_listing, 1) as units
                from public.ops_order_lines ol left join public.ops_listings l on l.id = ol.listing_id
               where ol.order_id = oid and ol.stock_deducted loop
      insert into public.ops_stock_movements (product_id, qty_change, reason, ref_type, ref_id, note)
      values (ln.product_id, ln.units, 'cancel', 'order', oid, (p->>'channel_id') || ' ' || (p->>'external_order_id') || ' cancelled');
      update public.ops_order_lines set stock_deducted = false where id = ln.id;
    end loop;
  end if;

  return oid;
end $$;

revoke execute on function public.ops_import_order(jsonb) from public, anon;
grant execute on function public.ops_import_order(jsonb) to authenticated, service_role;

-- Units per case for invoice lines (qty and unit_cost stay in single units).
alter table public.ops_invoice_lines add column if not exists pack integer not null default 1 check (pack > 0);

-- Channel tokens (e.g. Shopify OAuth). No policies: only the server's service role can read them.
create table if not exists public.ops_channel_secrets (
  channel_id text primary key references public.ops_channels(id),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.ops_channel_secrets enable row level security;
alter table public.ops_listings add column if not exists inventory_item_id text;
