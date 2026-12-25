-- 1. Randevu, alındığı günkü fiyatı kendinde taşır; hizmete zam gelince eski borçlar değişmez. (SPEC ODE-5)
-- 2. "Kendi takvimi" rolündeki personel başkasının randevusunu ve talebini okuyamaz, yazamaz. (SPEC YET-7)
-- 20261225_03 sonrası çalıştırılır; tekrar çalıştırılabilir.
-- 20261225_02 bir daha çalıştırılırsa politikaları eski haline döndürür, ardından bu da yeniden çalıştırılmalı.
begin;

-- ---------------------------------------------------------------------
-- 1. Randevu fiyatı
-- ---------------------------------------------------------------------
alter table public.sessions add column if not exists price numeric;

create or replace function public.set_session_price() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.treatment_id is not null and (tg_op = 'INSERT' or new.treatment_id is distinct from old.treatment_id) then
    select t.price into new.price from public.treatments t where t.id = new.treatment_id;
  elsif tg_op = 'UPDATE' then
    -- Hizmet silinince de (treatment_id boşalır) fiyat kalır. Tarayıcıdan gelen fiyat dikkate alınmaz.
    if coalesce(auth.jwt() ->> 'role', '') in ('anon', 'authenticated') then new.price := old.price; end if;
  else
    new.price := null;
  end if;
  return new;
end $$;
revoke all on function public.set_session_price() from public, anon, authenticated;

-- Eski randevuların o günkü fiyatı bilinmiyor: bugünkü fiyat yazılır ve bundan sonra değişmez
drop trigger if exists set_session_price on public.sessions;
update public.sessions s set price = t.price
from public.treatments t where t.id = s.treatment_id and s.price is null;
create trigger set_session_price before insert or update on public.sessions
for each row execute function public.set_session_price();

-- ---------------------------------------------------------------------
-- 2. Yalnızca kendi takvimi
-- ---------------------------------------------------------------------
-- Rolü "kendi takvimi" olan personelin kimliği; diğer herkes için null.
create or replace function public.own_calendar_staff() returns uuid
language sql stable security definer set search_path = public as $$
  select staff_id from public._live_session() where app_role = 'therapist'
$$;
revoke all on function public.own_calendar_staff() from public;
grant execute on function public.own_calendar_staff() to anon, authenticated;

do $$
declare
  t record;
  own text := 'clinic_id = (select public.current_clinic_id())';
  -- Kişisi seçilmemiş kayıt herkesindir; sahipsiz kalıp gözden kaçmasın
  mine text := '((select public.own_calendar_staff()) is null or therapist_id is null'
            || ' or therapist_id = (select public.own_calendar_staff()))';
  cond_write text; cond_delete text;
begin
  for t in
    select * from (values
      ('sessions',         '''sessions'', ''requests'', ''patients''', '''sessions'', ''requests'', ''patients'''),
      ('session_requests', '''requests'', ''sessions'', ''patients''', '''requests'', ''patients''')
    ) v(tbl, w, d)
  loop
    cond_write  := own || format(' and (select public.has_tab(%s)) and ', t.w) || mine;
    cond_delete := own || format(' and (select public.has_tab(%s)) and ', t.d) || mine;
    execute format('drop policy if exists tenant_select on public.%I', t.tbl);
    execute format('drop policy if exists tenant_insert on public.%I', t.tbl);
    execute format('drop policy if exists tenant_update on public.%I', t.tbl);
    execute format('drop policy if exists tenant_delete on public.%I', t.tbl);
    -- Ödeme ya da rapor yetkisi verilen personel hepsini okur; yoksa borç ve rapor yanlış çıkardı
    execute format('create policy tenant_select on public.%I for select to authenticated using (%s and (%s or (select public.has_tab(''payments'', ''reports''))))', t.tbl, own, mine);
    execute format('create policy tenant_insert on public.%I for insert to authenticated with check (%s)', t.tbl, cond_write);
    execute format('create policy tenant_update on public.%I for update to authenticated using (%s) with check (%s)', t.tbl, cond_write, cond_write);
    execute format('create policy tenant_delete on public.%I for delete to authenticated using (%s)', t.tbl, cond_delete);
  end loop;
end $$;

-- Müşteriyi silmek başkasının randevularını da siler; göremediği randevuyu silmesin
create or replace function public.patients_guard_other_calendar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_me uuid;
begin
  if pg_trigger_depth() = 1 and coalesce(auth.jwt() ->> 'role', '') = 'authenticated' then
    v_me := public.own_calendar_staff();
    if v_me is not null and exists (
      select 1 from public.sessions where patient_id = old.id and therapist_id is not null and therapist_id <> v_me
    ) then
      raise exception 'patient_has_other_sessions' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return old;
end $$;
revoke all on function public.patients_guard_other_calendar() from public, anon, authenticated;
drop trigger if exists patients_guard_other_calendar on public.patients;
create trigger patients_guard_other_calendar before delete on public.patients
for each row execute function public.patients_guard_other_calendar();

-- Paket sayacı ("5 / 10") bütün randevulara göre doğru kalsın: başkasının randevusunun içeriği değil, yalnızca sayılar döner.
create or replace function public.own_calendar_progress() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select clinic_id, staff_id from public._live_session()),
  numbered as (
    select s.id, s.patient_id, s.therapist_id, s.status,
           row_number() over (partition by s.patient_id order by s.session_date, s.session_time, s.id) as seq
    from public.sessions s join me on me.clinic_id = s.clinic_id
  )
  select jsonb_build_object(
    'completed', coalesce((select jsonb_object_agg(patient_id, n) from (
        select patient_id, count(*) as n from numbered
        where status = 'tamamlandi' and patient_id is not null group by patient_id) c), '{}'::jsonb),
    'order', coalesce((select jsonb_object_agg(n.id, n.seq) from numbered n, me
        where n.therapist_id is null or n.therapist_id = me.staff_id), '{}'::jsonb))
$$;
revoke all on function public.own_calendar_progress() from public, anon;
grant execute on function public.own_calendar_progress() to authenticated;

commit;
