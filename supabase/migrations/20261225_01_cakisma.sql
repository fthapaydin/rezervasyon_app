-- Çakışma kontrolü: aynı kişiye (ya da sahaya/korta) ve aynı müşteriye üst üste binen randevu yazılamaz.
-- Başlangıç saati değil, hizmetin süresi (treatments.duration_minutes) esas alınır; hizmet yoksa 60 dakika.
-- Aynı kural uygulamalarda: shared/conflictUtils.js. Biri değişirse diğeri de değişmeli.
-- Eskiden kalmış çakışan kayıtlara dokunmaz; yalnızca yeni eklenen ya da yeri değiştirilen randevuya bakar.
-- 20261212_01 sonrası çalıştırılır; tekrar çalıştırılabilir.
begin;

create or replace function public._treatment_duration(p_treatment_id uuid) returns interval
language sql stable security definer set search_path = public as $$
  select make_interval(mins => coalesce(
    (select nullif(greatest(t.duration_minutes, 0), 0) from public.treatments t where t.id = p_treatment_id), 60))
$$;
revoke all on function public._treatment_duration(uuid) from public, anon, authenticated;

create or replace function public.sessions_no_overlap() returns trigger
language plpgsql volatile security definer set search_path = public as $$
declare
  v_start timestamp := new.session_date + new.session_time;
  v_end timestamp;
  v_same_staff boolean;
begin
  if new.status is not distinct from 'iptal' then
    return new;
  end if;
  -- Durum ya da not değişikliği engellenmez; yalnızca yer değişince ve iptal geri alınınca bakılır
  if tg_op = 'UPDATE'
     and old.status is distinct from 'iptal'
     and (old.session_date, old.session_time, old.therapist_id, old.patient_id, old.treatment_id)
         is not distinct from
         (new.session_date, new.session_time, new.therapist_id, new.patient_id, new.treatment_id) then
    return new;
  end if;

  -- Aynı anda kaydedilen iki randevu birbirini görsün
  perform pg_advisory_xact_lock(hashtextextended('sessions:' || coalesce(new.clinic_id::text, ''), 0));
  v_end := v_start + public._treatment_duration(new.treatment_id);

  select s.therapist_id is not distinct from new.therapist_id and new.therapist_id is not null into v_same_staff
  from public.sessions s
  where s.clinic_id is not distinct from new.clinic_id
    and s.id <> new.id
    and s.status is distinct from 'iptal'
    and (s.therapist_id = new.therapist_id or s.patient_id = new.patient_id)
    and s.session_date between new.session_date - 1 and new.session_date + 1
    and s.session_date + s.session_time < v_end
    and s.session_date + s.session_time + public._treatment_duration(s.treatment_id) > v_start
  order by 1 desc
  limit 1;

  if found then
    raise exception 'session_conflict' using
      errcode = 'exclusion_violation',
      detail = case when v_same_staff then 'staff' else 'client' end;
  end if;
  return new;
end $$;
revoke all on function public.sessions_no_overlap() from public, anon, authenticated;

drop trigger if exists sessions_no_overlap on public.sessions;
create trigger sessions_no_overlap before insert or update on public.sessions
for each row execute function public.sessions_no_overlap();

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
  v_start timestamp;
  v_end timestamp;
  v_free uuid[];
  v_unassigned int;
  v_staff_count int;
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

  -- Aynı anda gelen iki talep / kayıt birbirini görsün
  perform pg_advisory_xact_lock(hashtextextended('sessions:' || p_clinic_id::text, 0));

  -- Hizmetin süresi boyunca boş personel var mı? (paneldeki freeStaff ile aynı kural)
  v_start := p_date + p_time;
  v_end := v_start + public._treatment_duration(p_treatment_id);
  select count(*) into v_unassigned
  from public.sessions s
  where s.clinic_id = p_clinic_id and s.therapist_id is null and s.status is distinct from 'iptal'
    and s.session_date between p_date - 1 and p_date + 1
    and s.session_date + s.session_time < v_end
    and s.session_date + s.session_time + public._treatment_duration(s.treatment_id) > v_start;
  select count(*), coalesce(array_agg(st.id) filter (where not exists (
      select 1 from public.sessions s
      where s.clinic_id = p_clinic_id and s.therapist_id = st.id and s.status is distinct from 'iptal'
        and s.session_date between p_date - 1 and p_date + 1
        and s.session_date + s.session_time < v_end
        and s.session_date + s.session_time + public._treatment_duration(s.treatment_id) > v_start
    )), '{}')
  into v_staff_count, v_free
  from public.staff st
  where st.clinic_id = p_clinic_id and coalesce(st.is_active, true)
    and (st.role in ('therapist', 'admin') or st.id = p_therapist_id);
  if (v_staff_count = 0 and v_unassigned > 0)
     or (v_staff_count > 0 and cardinality(v_free) <= v_unassigned)
     or (p_therapist_id is not null and not p_therapist_id = any(v_free)) then
    return jsonb_build_object('ok', false, 'code', 'slot_taken');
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
      and requested_date + requested_time < v_end
      and requested_date + requested_time + public._treatment_duration(treatment_id) > v_start
  ) then
    return jsonb_build_object('ok', false, 'code', 'duplicate_slot');
  end if;

  if exists (
    select 1 from public.sessions s
    where s.clinic_id = p_clinic_id and s.patient_id = v_patient_id and s.status is distinct from 'iptal'
      and s.session_date between p_date - 1 and p_date + 1
      and s.session_date + s.session_time < v_end
      and s.session_date + s.session_time + public._treatment_duration(s.treatment_id) > v_start
  ) then
    return jsonb_build_object('ok', false, 'code', 'client_busy');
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
