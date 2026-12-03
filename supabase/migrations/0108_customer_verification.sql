-- =====================================================================
--  0108 — MIJOZ PROFILINI TASDIQLASH (verification)
--
--  4 bo'lak — Supabase SQL Editor'da KETMA-KET qo'yiladi (har biri alohida
--  Run). Hammasi qayta ishga tushirishga chidamli (if not exists /
--  drop ... if exists / on conflict do nothing).
--
--   1/4  customers ustunlari + arizalar + ko'rishlar auditi jadvallari
--   2/4  ruxsat (customers.verify) + RLS
--   3/4  customers verification ustunlari qo'riqchisi (trigger) + private bucket
--   4/4  GRANDFATHER — eski (bajarilgan buyurtmasi bor) mijozlar 'approved'
--
--  DEPLOY TARTIBI: avval SHU migratsiya (4 bo'lak), keyin kod. Kod
--  verification_status ustunini o'qiydi; migratsiyasiz pul amallari
--  "tasdiqlanmagan" deb to'silmaydi (kod ustun yo'qligini bilib, to'siqni
--  o'tkazib yuboradi — eski xatti-harakat), lekin ariza yuborib bo'lmaydi.
-- =====================================================================


-- =====================================================================
--  BO'LAK 1/4 — JADVALLAR
-- =====================================================================

alter table customers add column if not exists verification_status text not null default 'unverified';
alter table customers drop constraint if exists customers_verification_status_check;
alter table customers add constraint customers_verification_status_check
  check (verification_status in ('unverified', 'pending', 'approved', 'rejected'));
alter table customers add column if not exists verified_at timestamptz;
alter table customers add column if not exists verified_by uuid references profiles(id) on delete set null;
create index if not exists idx_customers_verification_status on customers(verification_status);

create table if not exists customer_verification_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  player_id text not null,
  account_path text not null,
  history_path text not null,
  declared_name text,
  api_name text,
  api_currency_id text,
  name_match boolean,
  api_check_failed boolean not null default false,
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references profiles(id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text
);
create index if not exists idx_cvr_status_submitted on customer_verification_requests(status, submitted_at);
create index if not exists idx_cvr_customer_submitted on customer_verification_requests(customer_id, submitted_at desc);

create table if not exists customer_verification_views (
  id bigserial primary key,
  request_id uuid not null references customer_verification_requests(id) on delete cascade,
  viewer_id uuid not null references profiles(id),
  which text not null check (which in ('account', 'history')),
  viewed_at timestamptz not null default now()
);
create index if not exists idx_cvv_request on customer_verification_views(request_id, viewed_at desc);


-- =====================================================================
--  BO'LAK 2/4 — RUXSAT + RLS
-- =====================================================================

-- customers.verify -> super_admin + operator (0099 naqshi).
insert into permissions (key, description)
values ('customers.verify', 'Mijoz profilini tasdiqlash arizalarini ko''rish va hal qilish')
on conflict (key) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
where r.key in ('super_admin', 'operator') and p.key = 'customers.verify'
on conflict (role_id, permission_id) do nothing;

-- Arizalar: mijozga to'g'ridan-to'g'ri INSERT YO'Q (faqat server / service
-- role). SELECT/UPDATE — customers.verify. DELETE policy YO'Q — hech kim
-- (brauzerdan) o'chira olmaydi.
alter table customer_verification_requests enable row level security;
drop policy if exists "cvr verify read" on customer_verification_requests;
create policy "cvr verify read" on customer_verification_requests
  for select using (has_permission('customers.verify'));
drop policy if exists "cvr verify update" on customer_verification_requests;
create policy "cvr verify update" on customer_verification_requests
  for update using (has_permission('customers.verify')) with check (has_permission('customers.verify'));

-- Ko'rishlar auditi: SELECT/INSERT — customers.verify. UPDATE/DELETE YO'Q.
alter table customer_verification_views enable row level security;
drop policy if exists "cvv verify read" on customer_verification_views;
create policy "cvv verify read" on customer_verification_views
  for select using (has_permission('customers.verify'));
drop policy if exists "cvv verify insert" on customer_verification_views;
create policy "cvv verify insert" on customer_verification_views
  for insert with check (has_permission('customers.verify') and viewer_id = auth.uid());


-- =====================================================================
--  BO'LAK 3/4 — USTUN QO'RIQCHISI + PRIVATE BUCKET
-- =====================================================================

-- customers.verification_status / verified_at / verified_by — FAQAT server
-- (service role, auth.uid() is null) o'zgartiradi. Foydalanuvchi sessiyasidan
-- kelgan UPDATE bu ustunlardan birortasini HAQIQATAN o'zgartirmoqchi bo'lsa
-- (is distinct from) — XATO (raise exception). Jim qaytarish emas: agar
-- ertaga biror marshrut service role o'rniga oddiy sessiya bilan ishlasa,
-- tasdiqlash "hech narsa qilmay" o'tib ketmasin, xato darhol ko'rinsin.
-- Ustunlar o'zgarmayotgan bo'lsa (butun qatorni yuboradigan oddiy UPDATE)
-- — o'tkaziladi. Mijozlar Supabase auth foydalanuvchisi emas (mini app
-- service role orqali ishlaydi); holatni faqat decide marshruti o'zgartiradi.
create or replace function public.guard_customer_verification_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if auth.uid() is null then
    return new; -- service role yoki SQL editor
  end if;

  if new.verification_status is distinct from old.verification_status
     or new.verified_at is distinct from old.verified_at
     or new.verified_by is distinct from old.verified_by then
    raise exception 'customers.verification_* ustunlarini faqat server (service role) o''zgartira oladi'
      using errcode = '42501';
  end if;

  return new;
end;
$fn$;

drop trigger if exists trg_guard_customer_verification_columns on customers;
create trigger trg_guard_customer_verification_columns
  before update on customers
  for each row execute function public.guard_customer_verification_columns();

-- Private bucket (0019 naqshi). public=false; storage.objects uchun BU
-- bucket'ga hech qanday policy YO'Q — anon/authenticated o'qiy ham, yoza ham
-- olmaydi. Yuklash va 60 soniyalik signed URL faqat server (service role).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('customer-verification', 'customer-verification', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;


-- =====================================================================
--  BO'LAK 4/4 — GRANDFATHER (eski mijozlar bloklanmasin)
--
--  Kamida bitta bajarilgan (status='completed') buyurtmasi bor mijozlar
--  'approved' bo'ladi (verified_by = null — tizim tomonidan). Avval SELECT
--  natijasini ko'ring, keyin UPDATE'ni ishga tushiring.
-- =====================================================================

-- (a) Nechta mijozga tegadi:
select count(*) as grandfather_count
from customers c
where c.verification_status <> 'approved'
  and exists (select 1 from telegram_orders o where o.customer_id = c.id and o.status = 'completed');

-- (b) UPDATE:
update customers c
set verification_status = 'approved', verified_at = now(), verified_by = null
where c.verification_status <> 'approved'
  and exists (select 1 from telegram_orders o where o.customer_id = c.id and o.status = 'completed');
