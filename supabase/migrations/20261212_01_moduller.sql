-- Modüller: işletme "Online randevu" modülünü kapattıysa herkese açık siteden talep alınmaz.
-- Modül ayarı clinics.working_days.modules.online_booking (false = kapalı) içinde durur; orada yoksa
-- working_schedule'a bakılır (uygulamalardaki getClinicSettings ile aynı öncelik);
-- anahtar yoksa açık kabul edilir. Arayüz zaten gizliyor; bu kontrol doğrudan RPC çağrısına karşı.
-- 20261211_01 sonrası çalıştırılır; tekrar çalıştırılabilir.
begin;

create or replace function public._clinic_accepts_online(c public.clinics) returns boolean
language sql immutable as $$
  select c.status is distinct from 'pasif'
     and coalesce(
           case when jsonb_typeof(c.working_days) = 'object'
                then (c.working_days -> 'modules' ->> 'online_booking')::boolean
           end,
           case when jsonb_typeof(c.working_schedule) = 'object'
                then (c.working_schedule -> 'modules' ->> 'online_booking')::boolean
           end,
           true)
$$;

create or replace function public.public_create_booking_request(
  p_clinic_id uuid,
  p_full_name text,
  p_phone text,
  p_treatment_id uuid,
  p_therapist_id uuid,
  p_date date,
  p_time time,
  p_notes text default null,
  p_complaint text default null
) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_name text := left(trim(coalesce(p_full_name, '')), 100);
  v_clinic public.clinics;
  v_patient_id uuid;
  v_pending int;
  v_request_id uuid;
begin
  select * into v_clinic from public.clinics where id = p_clinic_id;
  if v_clinic.id is null or not public._clinic_accepts_online(v_clinic) then
    return jsonb_build_object('ok', false, 'code', 'clinic_unavailable');
  end if;
  if length(v_digits) not between 10 and 13 then
    return jsonb_build_object('ok', false, 'code', 'invalid_phone');
  end if;
  if length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'code', 'invalid_name');
  end if;
  if p_date is null or p_time is null
     or (p_date + p_time) <= (now() at time zone 'Europe/Istanbul')
     or p_date > current_date + 180 then
    return jsonb_build_object('ok', false, 'code', 'invalid_slot');
  end if;
  if p_treatment_id is not null and not exists (
    select 1 from public.treatments where id = p_treatment_id and clinic_id = p_clinic_id
  ) then
    return jsonb_build_object('ok', false, 'code', 'invalid_treatment');
  end if;
  if p_therapist_id is not null and not exists (
    select 1 from public.staff where id = p_therapist_id and clinic_id = p_clinic_id and coalesce(is_active, true)
  ) then
    return jsonb_build_object('ok', false, 'code', 'invalid_staff');
  end if;

  select id into v_patient_id
  from public.patients
  where clinic_id = p_clinic_id
    and regexp_replace(phone, '\D', '', 'g') like '%' || right(v_digits, 10)
  order by created_at
  limit 1;

  if v_patient_id is null then
    insert into public.patients (clinic_id, full_name, phone, total_sessions, complaint)
    values (p_clinic_id, v_name, v_digits, 10, left(nullif(trim(coalesce(p_complaint, '')), ''), 1000))
    returning id into v_patient_id;
  end if;

  select count(*) into v_pending
  from public.session_requests
  where patient_id = v_patient_id and clinic_id = p_clinic_id and status = 'bekliyor';
  if v_pending >= 2 then
    return jsonb_build_object('ok', false, 'code', 'too_many_pending');
  end if;

  if exists (
    select 1 from public.session_requests
    where patient_id = v_patient_id and clinic_id = p_clinic_id and status = 'bekliyor'
      and requested_date = p_date and date_trunc('minute', requested_time) = date_trunc('minute', p_time)
  ) then
    return jsonb_build_object('ok', false, 'code', 'duplicate_slot');
  end if;

  insert into public.session_requests
    (clinic_id, patient_id, treatment_id, therapist_id, requested_date, requested_time, notes, status)
  values
    (p_clinic_id, v_patient_id, p_treatment_id, p_therapist_id, p_date, p_time,
     left(nullif(trim(coalesce(p_notes, '')), ''), 1000), 'bekliyor')
  returning id into v_request_id;

  return jsonb_build_object('ok', true, 'request_id', v_request_id);
end $$;

revoke all on function public.public_create_booking_request(uuid, text, text, uuid, uuid, date, time, text, text) from public;
grant execute on function public.public_create_booking_request(uuid, text, text, uuid, uuid, date, time, text, text) to anon, authenticated;

commit;
