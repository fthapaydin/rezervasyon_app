-- =====================================================================
-- Faz 1 — Güvenlik temeli (1/2)
-- Supabase SQL Editor'de TEK SEFERDE çalıştırın. Hepsi tek transaction:
-- bir hata olursa hiçbir değişiklik kalmaz.
--
-- Yaptıkları:
--   1. patients / treatments / sessions / payments / session_requests
--      tablolarına clinic_id ekler ve mevcut kayıtları geri doldurur
--      (tenantIsolation.js'teki istemci kurallarıyla aynı mantık).
--   2. Şifreleri bcrypt ile özetleyip yalnızca backend'in okuyabildiği
--      app_credentials tablosuna taşır (eski kolonları 02 dosyası temizler).
--   3. Tüm tablolarda RLS'i açar; erişim JWT içindeki clinic_id ve
--      app_role claim'lerine bağlanır.
--   4. Herkese açık rezervasyon sitesi için SECURITY DEFINER RPC'ler ekler.
--
-- Ön koşul: backend .env'de SUPABASE_SERVICE_ROLE_KEY ve SUPABASE_JWT_SECRET
-- tanımlı olmalı ve yeni backend + frontend'ler bu dosyayla AYNI ANDA
-- yayına alınmalı (eski frontend RLS açıldıktan sonra veri göremez).
-- =====================================================================

begin;

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 0. Yardımcı fonksiyonlar (JWT claim'leri)
-- ---------------------------------------------------------------------
create or replace function public.current_clinic_id() returns uuid
language sql stable as $$
  select nullif(coalesce(auth.jwt() ->> 'clinic_id', ''), '')::uuid
$$;

create or replace function public.current_app_role() returns text
language sql stable as $$
  select coalesce(auth.jwt() ->> 'app_role', '')
$$;

create or replace function public.is_superadmin() returns boolean
language sql stable as $$
  select public.current_app_role() = 'superadmin'
$$;

-- İşletme sahibi veya yönetici rolündeki personel
create or replace function public.is_clinic_manager() returns boolean
language sql stable as $$
  select public.current_app_role() in ('owner', 'admin')
$$;

-- ---------------------------------------------------------------------
-- 1. clinic_id kolonları
-- ---------------------------------------------------------------------
alter table public.patients         add column if not exists clinic_id uuid references public.clinics(id) on delete cascade;
alter table public.treatments       add column if not exists clinic_id uuid references public.clinics(id) on delete cascade;
alter table public.sessions         add column if not exists clinic_id uuid references public.clinics(id) on delete cascade;
alter table public.payments         add column if not exists clinic_id uuid references public.clinics(id) on delete cascade;
alter table public.session_requests add column if not exists clinic_id uuid references public.clinics(id) on delete cascade;

-- ---------------------------------------------------------------------
-- 2. Geri doldurma (backfill)
-- ---------------------------------------------------------------------

-- 2a. Hizmetler: kliniğin tenant_treatment_ids listesi
update public.treatments t
set clinic_id = c.id
from public.clinics c
where t.clinic_id is null
  and (
    (jsonb_typeof(c.working_schedule -> 'tenant_treatment_ids') = 'array'
       and (c.working_schedule -> 'tenant_treatment_ids') ? t.id::text)
    or
    (jsonb_typeof(c.working_days -> 'tenant_treatment_ids') = 'array'
       and (c.working_days -> 'tenant_treatment_ids') ? t.id::text)
  );

-- 2b. Hizmetler: atanmış personelin kliniği
update public.treatments t
set clinic_id = s.clinic_id
from public.staff s
where t.clinic_id is null
  and s.clinic_id is not null
  and jsonb_typeof(t.assigned_staff_ids) = 'array'
  and t.assigned_staff_ids ? s.id::text;

-- 2c. Müşteriler: notlardaki [CID:<uuid>] etiketi
update public.patients p
set clinic_id = c.id
from public.clinics c
where p.clinic_id is null
  and p.notes like '%[CID:' || c.id::text || ']%';

-- 2d. Müşteriler: kliniğin tenant_patient_ids listesi
update public.patients p
set clinic_id = c.id
from public.clinics c
where p.clinic_id is null
  and (
    (jsonb_typeof(c.working_schedule -> 'tenant_patient_ids') = 'array'
       and (c.working_schedule -> 'tenant_patient_ids') ? p.id::text)
    or
    (jsonb_typeof(c.working_days -> 'tenant_patient_ids') = 'array'
       and (c.working_days -> 'tenant_patient_ids') ? p.id::text)
  );

-- 2e. Müşteriler: ilk seansının / talebinin personel ya da hizmet kliniği
update public.patients p
set clinic_id = x.clinic_id
from (
  select distinct on (a.patient_id) a.patient_id, a.clinic_id
  from (
    select s.patient_id, coalesce(st.clinic_id, tr.clinic_id) as clinic_id, s.created_at
    from public.sessions s
    left join public.staff st on st.id = s.therapist_id
    left join public.treatments tr on tr.id = s.treatment_id
    union all
    select r.patient_id, coalesce(st.clinic_id, tr.clinic_id), r.created_at
    from public.session_requests r
    left join public.staff st on st.id = r.therapist_id
    left join public.treatments tr on tr.id = r.treatment_id
  ) a
  where a.patient_id is not null and a.clinic_id is not null
  order by a.patient_id, a.created_at
) x
where p.id = x.patient_id
  and p.clinic_id is null;

-- 2f. Etiketsiz eski müşteriler: istemcide olduğu gibi eski demo kliniğine
update public.patients p
set clinic_id = 'c1111111-1111-1111-1111-111111111111'
where p.clinic_id is null
  and exists (select 1 from public.clinics where id = 'c1111111-1111-1111-1111-111111111111');

-- 2g. Seanslar: personel > müşteri > hizmet
update public.sessions s
set clinic_id = coalesce(
  (select clinic_id from public.staff where id = s.therapist_id),
  (select clinic_id from public.patients where id = s.patient_id),
  (select clinic_id from public.treatments where id = s.treatment_id)
)
where s.clinic_id is null;

-- 2h. Talepler: personel > müşteri > hizmet > notlardaki [CLINIC:<uuid>]
update public.session_requests r
set clinic_id = coalesce(
  (select clinic_id from public.staff where id = r.therapist_id),
  (select clinic_id from public.patients where id = r.patient_id),
  (select clinic_id from public.treatments where id = r.treatment_id),
  (select c.id from public.clinics c where r.notes like '%[CLINIC:' || c.id::text || ']%' limit 1)
)
where r.clinic_id is null;

-- 2i. Ödemeler: seans > müşteri
update public.payments pay
set clinic_id = coalesce(
  (select clinic_id from public.sessions where id = pay.session_id),
  (select clinic_id from public.patients where id = pay.patient_id)
)
where pay.clinic_id is null;

-- Bağlanamayan kayıtları raporla (RLS açılınca kimse göremez; 02 dosyasından önce kontrol edin)
do $$
declare r record;
begin
  for r in
    select 'patients' t, count(*) n from public.patients where clinic_id is null
    union all select 'treatments', count(*) from public.treatments where clinic_id is null
    union all select 'sessions', count(*) from public.sessions where clinic_id is null
    union all select 'payments', count(*) from public.payments where clinic_id is null
    union all select 'session_requests', count(*) from public.session_requests where clinic_id is null
  loop
    if r.n > 0 then
      raise notice 'clinic_id atanamayan kayıt: % → %', r.t, r.n;
    end if;
  end loop;
end $$;

-- Yeni kayıtlarda clinic_id, giriş yapan kullanıcının token'ından gelir
alter table public.patients         alter column clinic_id set default public.current_clinic_id();
alter table public.treatments       alter column clinic_id set default public.current_clinic_id();
alter table public.sessions         alter column clinic_id set default public.current_clinic_id();
alter table public.payments         alter column clinic_id set default public.current_clinic_id();
alter table public.session_requests alter column clinic_id set default public.current_clinic_id();
alter table public.staff            alter column clinic_id set default public.current_clinic_id();

create index if not exists patients_clinic_idx         on public.patients (clinic_id);
create index if not exists treatments_clinic_idx       on public.treatments (clinic_id);
create index if not exists sessions_clinic_date_idx    on public.sessions (clinic_id, session_date);
create index if not exists payments_clinic_idx         on public.payments (clinic_id);
create index if not exists session_requests_clinic_idx on public.session_requests (clinic_id, requested_date);
create index if not exists staff_clinic_idx            on public.staff (clinic_id);

-- ---------------------------------------------------------------------
-- 3. Giriş bilgileri: yalnızca backend (service_role) okuyabilir
-- ---------------------------------------------------------------------
create table if not exists public.app_credentials (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  staff_id uuid references public.staff(id) on delete cascade,   -- null = işletme sahibi
  email text not null,
  password_hash text not null,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists app_credentials_email_uq on public.app_credentials (lower(email));
create unique index if not exists app_credentials_staff_uq on public.app_credentials (staff_id) where staff_id is not null;

alter table public.app_credentials enable row level security;  -- politika yok = yalnızca service_role
revoke all on public.app_credentials from anon, authenticated;

-- 3a. İşletme sahipleri (aynı e-postadan ilk açılan hesap kazanır)
insert into public.app_credentials (clinic_id, staff_id, email, password_hash)
select distinct on (lower(trim(c.email)))
  c.id, null, lower(trim(c.email)),
  case when c.password like '$2%' then c.password
       else extensions.crypt(c.password, extensions.gen_salt('bf', 10)) end
from public.clinics c
where coalesce(trim(c.email), '') <> ''
  and coalesce(c.password, '') not in ('', '[tasindi]')
order by lower(trim(c.email)), c.created_at
on conflict do nothing;

-- 3b. Personel. Varsayılan '123456' şifresi TAŞINMAZ: bu personelin şifresini
--     işletme sahibi Personel ekranından yeniden belirlemelidir.
insert into public.app_credentials (clinic_id, staff_id, email, password_hash)
select distinct on (lower(trim(s.email)))
  s.clinic_id, s.id, lower(trim(s.email)),
  case when pw.pw like '$2%' then pw.pw
       else extensions.crypt(pw.pw, extensions.gen_salt('bf', 10)) end
from public.staff s
join public.clinics c on c.id = s.clinic_id
cross join lateral (
  select coalesce(
    nullif(nullif(s.password, ''), '123456'),
    c.working_days     -> 'staff_meta' -> s.id::text ->> 'password',
    c.working_schedule -> 'staff_meta' -> s.id::text ->> 'password'
  ) as pw
) pw
where coalesce(trim(s.email), '') <> ''
  and coalesce(s.is_active, true)
  and pw.pw is not null
  and pw.pw not in ('', '123456', '[tasindi]')
order by lower(trim(s.email)), s.created_at
on conflict do nothing;

-- 3c. Personelin e-postası değişince giriş e-postası da değişir; e-posta silinirse giriş kapanır
create or replace function public.staff_sync_credential_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    if coalesce(trim(new.email), '') = '' then
      delete from public.app_credentials where staff_id = new.id;
    else
      update public.app_credentials
      set email = lower(trim(new.email)), updated_at = now()
      where staff_id = new.id;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists staff_sync_credential_email on public.staff;
create trigger staff_sync_credential_email after update of email on public.staff
for each row execute function public.staff_sync_credential_email();

-- ---------------------------------------------------------------------
-- 4. clinics koruması: işletme kendi durumunu, paketini, deneme süresini değiştiremez
-- ---------------------------------------------------------------------
create or replace function public.clinics_guard() returns trigger
language plpgsql as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'authenticated' and not public.is_superadmin() then
    new.status   := old.status;
    new.plan     := old.plan;
    new.email    := old.email;
    new.slug     := old.slug;
    new.password := old.password;
    if jsonb_typeof(old.working_schedule) = 'object' and old.working_schedule ? 'trial_ends_at' then
      new.working_schedule := (case when jsonb_typeof(new.working_schedule) = 'object'
                                    then new.working_schedule else '{}'::jsonb end)
                              || jsonb_build_object('trial_ends_at', old.working_schedule -> 'trial_ends_at');
    end if;
    if jsonb_typeof(old.working_days) = 'object' and old.working_days ? 'trial_ends_at' then
      new.working_days := (case when jsonb_typeof(new.working_days) = 'object'
                                then new.working_days else '{}'::jsonb end)
                          || jsonb_build_object('trial_ends_at', old.working_days -> 'trial_ends_at');
    end if;
  end if;
  return new;
end $$;

drop trigger if exists clinics_guard on public.clinics;
create trigger clinics_guard before update on public.clinics
for each row execute function public.clinics_guard();

-- ---------------------------------------------------------------------
-- 5. RLS
-- ---------------------------------------------------------------------
drop policy if exists "Allow public all clinics" on public.clinics;
drop policy if exists "Allow public all staff" on public.staff;
drop policy if exists "Allow public all patients" on public.patients;
drop policy if exists "Allow public all treatments" on public.treatments;
drop policy if exists "Allow public all sessions" on public.sessions;
drop policy if exists "Allow public all payments" on public.payments;
drop policy if exists "Allow public all session_requests" on public.session_requests;
drop policy if exists "Allow public all announcements" on public.announcements;
drop policy if exists "Allow public all demo_requests" on public.demo_requests;
drop policy if exists "Allow public all superadmins" on public.superadmins;

alter table public.clinics          enable row level security;
alter table public.staff            enable row level security;
alter table public.patients         enable row level security;
alter table public.treatments       enable row level security;
alter table public.sessions         enable row level security;
alter table public.payments         enable row level security;
alter table public.session_requests enable row level security;
alter table public.announcements    enable row level security;
alter table public.demo_requests    enable row level security;
alter table public.superadmins      enable row level security;   -- politika yok = yalnızca service_role

-- clinics
drop policy if exists clinics_select on public.clinics;
create policy clinics_select on public.clinics for select to authenticated
  using (id = public.current_clinic_id() or public.is_superadmin());
drop policy if exists clinics_update on public.clinics;
create policy clinics_update on public.clinics for update to authenticated
  using ((id = public.current_clinic_id() and public.is_clinic_manager()) or public.is_superadmin())
  with check ((id = public.current_clinic_id() and public.is_clinic_manager()) or public.is_superadmin());
drop policy if exists clinics_admin on public.clinics;
create policy clinics_admin on public.clinics for all to authenticated
  using (public.is_superadmin()) with check (public.is_superadmin());

-- staff: herkes kendi kliniğini görür, yalnızca sahip/yönetici değiştirir
drop policy if exists staff_select on public.staff;
create policy staff_select on public.staff for select to authenticated
  using (clinic_id = public.current_clinic_id() or public.is_superadmin());
drop policy if exists staff_write on public.staff;
create policy staff_write on public.staff for all to authenticated
  using ((clinic_id = public.current_clinic_id() and public.is_clinic_manager()) or public.is_superadmin())
  with check ((clinic_id = public.current_clinic_id() and public.is_clinic_manager()) or public.is_superadmin());

-- kiracı tabloları
do $$
declare t text;
begin
  foreach t in array array['patients', 'treatments', 'sessions', 'payments', 'session_requests'] loop
    execute format('drop policy if exists tenant_all on public.%I', t);
    execute format($f$
      create policy tenant_all on public.%I for all to authenticated
        using (clinic_id = public.current_clinic_id() or public.is_superadmin())
        with check (clinic_id = public.current_clinic_id() or public.is_superadmin())
    $f$, t);
  end loop;
end $$;

-- duyurular: herkes aktif olanları okur, yalnızca süper admin yazar
drop policy if exists announcements_read on public.announcements;
create policy announcements_read on public.announcements for select to anon, authenticated
  using (is_active or public.is_superadmin());
drop policy if exists announcements_admin on public.announcements;
create policy announcements_admin on public.announcements for all to authenticated
  using (public.is_superadmin()) with check (public.is_superadmin());

-- demo talepleri: herkes yalnızca 'bekliyor' durumunda ekleyebilir; okuma/yönetim süper admin
drop policy if exists demo_requests_insert on public.demo_requests;
create policy demo_requests_insert on public.demo_requests for insert to anon, authenticated
  with check (coalesce(status, 'bekliyor') = 'bekliyor' and admin_notes is null);
drop policy if exists demo_requests_admin on public.demo_requests;
create policy demo_requests_admin on public.demo_requests for all to authenticated
  using (public.is_superadmin()) with check (public.is_superadmin());

-- ---------------------------------------------------------------------
-- 6. Herkese açık rezervasyon sitesi RPC'leri (SECURITY DEFINER)
--    Yalnızca gerekli kolonları döner; isim / not / şifre dönmez.
-- ---------------------------------------------------------------------

-- Çalışma programı JSON'undan iç bilgileri ayıkla
create or replace function public._public_schedule(j jsonb) returns jsonb
language sql immutable as $$
  select case when jsonb_typeof(j) = 'object'
              then j - 'staff_meta' - 'tenant_patient_ids'
              else j end
$$;

create or replace function public._public_clinic(c public.clinics) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'slug', c.slug, 'owner_name', c.owner_name,
    'phone', c.phone, 'email', c.email, 'status', c.status, 'plan', c.plan,
    'city', c.city, 'district', c.district, 'address', c.address,
    'logo_url', c.logo_url, 'theme_color', c.theme_color,
    'work_start_time', c.work_start_time, 'work_end_time', c.work_end_time,
    'working_days', public._public_schedule(c.working_days),
    'working_schedule', public._public_schedule(c.working_schedule),
    'created_at', c.created_at
  )
$$;

-- "Ahmet Yılmaz" → "A*** Y***"
create or replace function public._mask_name(n text) returns text
language sql immutable as $$
  select string_agg(left(w, 1) || '***', ' ')
  from regexp_split_to_table(trim(coalesce(n, '')), '\s+') w
  where w <> ''
$$;

create or replace function public.public_list_clinics() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public._public_clinic(c) order by c.name), '[]'::jsonb)
  from public.clinics c
  where c.status = 'aktif'
$$;

create or replace function public.public_get_clinic(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select public._public_clinic(c)
  from public.clinics c
  where lower(c.slug) = lower(trim(p_slug))
  limit 1
$$;

create or replace function public.public_clinic_catalog(p_clinic_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'clinic_id', s.clinic_id, 'full_name', s.full_name, 'role', s.role,
        'title', s.title, 'color', s.color, 'is_active', s.is_active, 'created_at', s.created_at
      ) order by s.created_at)
      from public.staff s
      where s.clinic_id = p_clinic_id and coalesce(s.is_active, true)
    ), '[]'::jsonb),
    'treatments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'clinic_id', t.clinic_id, 'name', t.name, 'price', t.price,
        'duration_minutes', t.duration_minutes, 'assigned_staff_ids', t.assigned_staff_ids,
        'created_at', t.created_at
      ) order by t.created_at)
      from public.treatments t
      where t.clinic_id = p_clinic_id
    ), '[]'::jsonb)
  )
$$;

-- Takvim doluluk bilgisi: kim olduğu değil, yalnızca hangi slotun dolu olduğu
create or replace function public.public_busy_slots(p_clinic_id uuid, p_since date) returns jsonb
language sql stable security definer set search_path = public as $$
  with since as (select greatest(coalesce(p_since, current_date), current_date - 31) d)
  select jsonb_build_object(
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'session_date', s.session_date, 'session_time', s.session_time,
        'therapist_id', s.therapist_id, 'treatment_id', s.treatment_id, 'status', s.status))
      from public.sessions s, since
      where s.clinic_id = p_clinic_id and s.session_date >= since.d
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'requested_date', r.requested_date, 'requested_time', r.requested_time,
        'therapist_id', r.therapist_id, 'treatment_id', r.treatment_id, 'status', r.status))
      from public.session_requests r, since
      where r.clinic_id = p_clinic_id and r.requested_date >= since.d
    ), '[]'::jsonb)
  )
$$;

-- Telefonla randevu durumu sorgulama (maskeli isim, notsuz, son 90 gün)
-- NOT: Telefon doğrulaması (OTP) Faz 4'te eklenecek.
create or replace function public.public_lookup_by_phone(p_clinic_id uuid, p_phone text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_patient public.patients;
begin
  if length(v_digits) < 10 then
    return jsonb_build_object('found', false);
  end if;

  select * into v_patient
  from public.patients
  where clinic_id = p_clinic_id
    and regexp_replace(phone, '\D', '', 'g') like '%' || right(v_digits, 10)
  order by created_at
  limit 1;

  if v_patient.id is null then
    return jsonb_build_object('found', false);
  end if;

  return jsonb_build_object(
    'found', true,
    'masked_name', public._mask_name(v_patient.full_name),
    'total_sessions', v_patient.total_sessions,
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'session_date', s.session_date, 'session_time', s.session_time, 'status', s.status,
        'treatment', jsonb_build_object('name', t.name),
        'therapist', jsonb_build_object('full_name', st.full_name)
      ) order by s.session_date desc, s.session_time desc)
      from public.sessions s
      left join public.treatments t on t.id = s.treatment_id
      left join public.staff st on st.id = s.therapist_id
      where s.patient_id = v_patient.id and s.clinic_id = p_clinic_id
        and s.session_date >= current_date - 90
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'requested_date', r.requested_date, 'requested_time', r.requested_time,
        'status', r.status, 'rejection_reason', r.rejection_reason,
        'treatment', jsonb_build_object('name', t.name),
        'therapist', jsonb_build_object('full_name', st.full_name)
      ) order by r.created_at desc)
      from public.session_requests r
      left join public.treatments t on t.id = r.treatment_id
      left join public.staff st on st.id = r.therapist_id
      where r.patient_id = v_patient.id and r.clinic_id = p_clinic_id
        and r.created_at >= now() - interval '90 days'
    ), '[]'::jsonb)
  );
end $$;

-- Randevu talebi oluşturma: tüm kontroller sunucuda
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
  if v_clinic.id is null or v_clinic.status = 'pasif' then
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

revoke all on function public.public_list_clinics() from public;
revoke all on function public.public_get_clinic(text) from public;
revoke all on function public.public_clinic_catalog(uuid) from public;
revoke all on function public.public_busy_slots(uuid, date) from public;
revoke all on function public.public_lookup_by_phone(uuid, text) from public;
revoke all on function public.public_create_booking_request(uuid, text, text, uuid, uuid, date, time, text, text) from public;

grant execute on function public.public_list_clinics() to anon, authenticated;
grant execute on function public.public_get_clinic(text) to anon, authenticated;
grant execute on function public.public_clinic_catalog(uuid) to anon, authenticated;
grant execute on function public.public_busy_slots(uuid, date) to anon, authenticated;
grant execute on function public.public_lookup_by_phone(uuid, text) to anon, authenticated;
grant execute on function public.public_create_booking_request(uuid, text, text, uuid, uuid, date, time, text, text) to anon, authenticated;

commit;
