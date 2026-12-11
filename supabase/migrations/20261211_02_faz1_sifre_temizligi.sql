-- =====================================================================
-- Faz 1 — Güvenlik temeli (2/2): düz metin şifrelerin silinmesi
--
-- 01 dosyası çalıştırılıp yeni backend'le giriş (işletme sahibi + personel)
-- DENENDİKTEN SONRA çalıştırın. Geri alınamaz: düz metin şifreler silinir,
-- bcrypt özetleri app_credentials tablosunda kalır.
-- =====================================================================

begin;

-- Taşınmamış kimlik var mı? (varsa önce 01'i tekrar çalıştırın / elle ekleyin)
do $$
declare n int;
begin
  select count(*) into n
  from public.clinics c
  where coalesce(trim(c.email), '') <> ''
    and not exists (select 1 from public.app_credentials a where lower(a.email) = lower(trim(c.email)));
  if n > 0 then
    raise exception 'app_credentials kaydı olmayan % işletme var; temizlik durduruldu.', n;
  end if;
end $$;

-- İşletme şifreleri (kolon NOT NULL olduğu için işaret değeri yazılır)
update public.clinics set password = '[tasindi]' where password is distinct from '[tasindi]';

-- Personel şifreleri ve '123456' varsayılanı
alter table public.staff alter column password drop default;
update public.staff set password = null where password is not null;

-- working_days / working_schedule içindeki staff_meta.<id>.password alanları
update public.clinics c
set working_days = jsonb_set(
      c.working_days, '{staff_meta}',
      (select coalesce(jsonb_object_agg(k, v - 'password'), '{}'::jsonb)
       from jsonb_each(c.working_days -> 'staff_meta') e(k, v)))
where jsonb_typeof(c.working_days -> 'staff_meta') = 'object';

update public.clinics c
set working_schedule = jsonb_set(
      c.working_schedule, '{staff_meta}',
      (select coalesce(jsonb_object_agg(k, v - 'password'), '{}'::jsonb)
       from jsonb_each(c.working_schedule -> 'staff_meta') e(k, v)))
where jsonb_typeof(c.working_schedule -> 'staff_meta') = 'object';

-- Eski süper admin tablosundaki düz metin şifre (giriş artık .env'den)
update public.superadmins set password = '[tasindi]' where password is distinct from '[tasindi]';

commit;
