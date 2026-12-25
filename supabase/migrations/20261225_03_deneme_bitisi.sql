-- Deneme süresi biten işletme salt okunurdur: kayıtlarını görür, hiçbir şey ekleyemez, değiştiremez, silemez.
-- Randevu sayfası açık kalır ama yeni talep almaz. Süper admin ve sunucu (service_role) etkilenmez.
-- Süre uzatılınca ya da hesap aktif yapılınca kendiliğinden açılır.
-- 20261225_02 sonrası çalıştırılır; tekrar çalıştırılabilir.
-- 20261212_01 ya da 20261225_02 bir daha çalıştırılırsa bu da ardından yeniden çalıştırılmalı.
begin;

create or replace function public._trial_ended(c public.clinics) returns boolean
language sql stable as $$
  select c.status = 'deneme' and c.trial_ends_at is not null and c.trial_ends_at < now()
$$;

-- RLS yerine tetikleyici: RLS satırı sessizce atlardı, burada kullanıcıya neden yazılamadığı söylenebiliyor.
create or replace function public.block_when_trial_ended() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_clinic uuid;
begin
  -- Yalnızca tarayıcıdan gelen istekler; sunucu, süper admin ve SQL Editor serbest
  if coalesce(auth.jwt() ->> 'role', '') in ('anon', 'authenticated') and not public.is_superadmin() then
    v_clinic := coalesce(public.current_clinic_id(),
      (case when tg_table_name = 'clinics' then r ->> 'id' else r ->> 'clinic_id' end)::uuid);
    if exists (select 1 from public.clinics c where c.id = v_clinic and public._trial_ended(c)) then
      raise exception 'trial_ended' using errcode = 'P0001';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.block_when_trial_ended() from public, anon, authenticated;

do $$
declare t text;
begin
  -- Adı "a" ile başlar: tetikleyiciler ad sırasıyla çalışır, bu ilk olsun
  foreach t in array array['patients', 'treatments', 'staff', 'sessions', 'session_requests', 'payments'] loop
    execute format('drop trigger if exists a_trial_ended on public.%I', t);
    execute format('create trigger a_trial_ended before insert or update or delete on public.%I
                    for each row execute function public.block_when_trial_ended()', t);
  end loop;
end $$;
drop trigger if exists a_trial_ended on public.clinics;
create trigger a_trial_ended before update on public.clinics
for each row execute function public.block_when_trial_ended();

-- Randevu talebi: public_create_booking_request bu kontrolü zaten çağırıyor (clinic_unavailable döner)
create or replace function public._clinic_accepts_online(c public.clinics) returns boolean
language sql stable as $$
  select c.status is distinct from 'pasif'
     and not public._trial_ended(c)
     and coalesce(
           case when jsonb_typeof(c.working_days) = 'object'
                then (c.working_days -> 'modules' ->> 'online_booking')::boolean
           end,
           case when jsonb_typeof(c.working_schedule) = 'object'
                then (c.working_schedule -> 'modules' ->> 'online_booking')::boolean
           end,
           true)
$$;

-- Randevu sitesi de baştan "online randevu almıyor" göstersin; ziyaretçi formu boşuna doldurmasın
create or replace function public._public_clinic(c public.clinics) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'slug', c.slug, 'phone', c.phone,
    'city', c.city, 'district', c.district, 'address', c.address,
    'logo_url', c.logo_url, 'theme_color', c.theme_color,
    'work_start_time', c.work_start_time, 'work_end_time', c.work_end_time,
    'working_days', case when public._trial_ended(c) then
        (case when jsonb_typeof(d.days) = 'object' then d.days else '{}'::jsonb end)
        || jsonb_build_object('modules',
             (case when jsonb_typeof(d.days -> 'modules') = 'object' then d.days -> 'modules'
                   when jsonb_typeof(d.sched -> 'modules') = 'object' then d.sched -> 'modules'
                   else '{}'::jsonb end) || '{"online_booking": false}'::jsonb)
      else d.days end,
    'working_schedule', d.sched
  )
  from (select public._public_schedule(c.working_days) as days, public._public_schedule(c.working_schedule) as sched) d
$$;

commit;
