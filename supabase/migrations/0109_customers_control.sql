-- =====================================================================
--  0109 — MIJOZLAR NAZORATI: qo'lda pul bloki, tasdiq toifasi, tarix
--
--  4 bo'lak — Supabase SQL Editor'da KETMA-KET (har biri alohida Run).
--  Qayta ishga tushirishga chidamli (if not exists / drop ... if exists /
--  on conflict do nothing / create or replace).
--
--   1/4  customers qo'lda blok ustunlari + approve_category
--   2/4  customer_events jadvali (tarix/audit)
--   3/4  RLS (customer_events) — faqat SELECT/INSERT
--   4/4  0108 ustun qo'riqchisi kengaytirildi (money_* ustunlari ham)
--
--  TARTIB MUHIM: 4/4 money_* ustunlariga murojaat qiladi — 1/4 dan OLDIN
--  qo'llansa customers'dagi har qanday UPDATE "record new has no field"
--  bilan yiqiladi.
--
--  DEPLOY: avval SHU migratsiya (4 bo'lak), keyin kod. Kod ustunlar yo'qligini
--  bilib, qo'lda blok va tarixni o'tkazib yuboradi (eski xatti-harakat).
--
--  0090 dagi blocked_until (abandon avto-bloki) ga TEGILMAYDI — bu alohida
--  mexanizm.
-- =====================================================================


-- =====================================================================
--  BO'LAK 1/4 — USTUNLAR
-- =====================================================================

alter table customers add column if not exists money_blocked boolean not null default false;
alter table customers add column if not exists money_block_reason text;
alter table customers add column if not exists money_blocked_at timestamptz;
alter table customers add column if not exists money_blocked_by uuid references profiles(id) on delete set null;
create index if not exists idx_customers_money_blocked on customers(money_blocked) where money_blocked;

alter table customer_verification_requests add column if not exists approve_category text;
alter table customer_verification_requests drop constraint if exists customer_verification_requests_approve_category_check;
alter table customer_verification_requests add constraint customer_verification_requests_approve_category_check
  check (approve_category is null or approve_category in ('self', 'name_fixed', 'other_person'));


-- =====================================================================
--  BO'LAK 2/4 — customer_events (tarix va audit, faqat qo'shiladi)
-- =====================================================================

create table if not exists customer_events (
  id bigserial primary key,
  customer_id uuid not null references customers(id) on delete cascade,
  kind text not null check (kind in (
    'verification_submitted', 'verification_approved', 'verification_rejected',
    'name_changed', 'note', 'money_blocked', 'money_unblocked')),
  actor_kind text not null check (actor_kind in ('staff', 'customer', 'system')),
  actor_id uuid references profiles(id) on delete set null,
  summary text not null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_customer_events_customer on customer_events(customer_id, created_at desc);
create index if not exists idx_customer_events_kind on customer_events(kind, created_at desc);


-- =====================================================================
--  BO'LAK 3/4 — RLS
--  SELECT/INSERT: customers.verify YOKI customers.manage.
--  UPDATE/DELETE policy YO'Q — yozuv tahrirlanmaydi va o'chirilmaydi.
-- =====================================================================

alter table customer_events enable row level security;
drop policy if exists "customer_events staff read" on customer_events;
create policy "customer_events staff read" on customer_events
  for select using (has_permission('customers.verify') or has_permission('customers.manage'));
drop policy if exists "customer_events staff insert" on customer_events;
create policy "customer_events staff insert" on customer_events
  for insert with check (has_permission('customers.verify') or has_permission('customers.manage'));


-- =====================================================================
--  BO'LAK 4/4 — USTUN QO'RIQCHISI (0108 kengaytmasi)
--  verification_* VA money_* ustunlarini faqat server (service role,
--  auth.uid() is null) o'zgartiradi. Sessiyadan haqiqiy o'zgartirish
--  (is distinct from) -> XATO. O'zgarmasa — o'tkaziladi.
-- =====================================================================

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
     or new.verified_by is distinct from old.verified_by
     or new.money_blocked is distinct from old.money_blocked
     or new.money_block_reason is distinct from old.money_block_reason
     or new.money_blocked_at is distinct from old.money_blocked_at
     or new.money_blocked_by is distinct from old.money_blocked_by then
    raise exception 'customers.verification_* / money_* ustunlarini faqat server (service role) o''zgartira oladi'
      using errcode = '42501';
  end if;

  return new;
end;
$fn$;

drop trigger if exists trg_guard_customer_verification_columns on customers;
create trigger trg_guard_customer_verification_columns
  before update on customers
  for each row execute function public.guard_customer_verification_columns();
