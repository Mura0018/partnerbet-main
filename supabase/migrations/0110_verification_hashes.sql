-- =====================================================================
--  0110 — TASDIQLASH SKRINSHOTLARI XESHI (takrorlangan faylni aniqlash)
--
--  Yuklash paytida har faylning sha256 xeshi yoziladi. Operator oynasida
--  aynan shu xesh BOSHQA mijozning arizasida uchrasa — ogohlantirish.
--  CHEKLOV: faqat AYNAN bir xil faylni ushlaydi; rasm qayta siqilsa yoki
--  kesilsa xesh o'zgaradi.
--
--  Backfill YO'Q: eski arizalarning xeshi null qoladi (normal).
--  Qayta ishga tushirishga chidamli (if not exists). Bitta bo'lak.
--
--  DEPLOY: kod ustunlar yo'qligini bilib, xeshsiz yozadi va takrorlanish
--  tekshiruvini jimgina o'tkazib yuboradi — tartib qat'iy emas.
-- =====================================================================

alter table customer_verification_requests add column if not exists account_sha256 text;
alter table customer_verification_requests add column if not exists history_sha256 text;

create index if not exists idx_cvr_account_sha256 on customer_verification_requests(account_sha256)
  where account_sha256 is not null;
create index if not exists idx_cvr_history_sha256 on customer_verification_requests(history_sha256)
  where history_sha256 is not null;
