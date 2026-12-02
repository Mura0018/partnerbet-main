-- =====================================================================
--  0107 — IMZO DIAGNOSTIKASI JURNALI: 'users_test' turi
--
--  cashdesk_diagnostic_log.kind CHECK (0094) faqat 'balance_test' va
--  'dry_run' ni bilardi. Imzo diagnostikasiga "Поиск игрока" (Users) sinovi
--  qo'shildi — endi uning yozuvlari o'z turi bilan ('users_test') saqlanadi.
--
--  0094 dagi CHECK nomsiz (inline) yaratilgan — Postgres avtomatik nomi
--  cashdesk_diagnostic_log_kind_check. Qayta ishga tushirishga chidamli:
--  drop constraint if exists, keyin qayta yaratish.
--
--  DEPLOY TARTIBI: avval SHU migratsiya, keyin kod (kod endi doimiy
--  'users_test' yozadi; migratsiyasiz Users sinovining jurnal yozuvi rad
--  etiladi — sinovning o'zi va natijasi ishlayveradi, faqat qayd tushmaydi).
-- =====================================================================

alter table cashdesk_diagnostic_log drop constraint if exists cashdesk_diagnostic_log_kind_check;
alter table cashdesk_diagnostic_log add constraint cashdesk_diagnostic_log_kind_check
  check (kind in ('balance_test', 'dry_run', 'users_test'));
