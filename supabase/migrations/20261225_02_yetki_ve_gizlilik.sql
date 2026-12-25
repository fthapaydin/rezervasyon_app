-- =====================================================================
-- Yetki ve gizlilik sıkılaştırması
-- 20261225_01 sonrası çalıştırılır; tekrar çalıştırılabilir. Tek transaction.
-- DİKKAT: 20261211_01 yeniden çalıştırılırsa bu dosya da ARDINDAN yeniden çalıştırılmalı
-- (01 eski, geniş politikaları geri getirir).
--
--  1. Oturum her sorguda canlı doğrulanır: pasif işletme, kapatılan personel,
--     değişen rol ve değişen şifre eski token'ı anında geçersiz kılar.
--  2. Bölüm yetkileri (allowed_tabs) veritabanında da geçerlidir.
--  3. Süper admin işletmelerin müşteri / randevu / ödeme kayıtlarını okuyamaz; yalnızca sayıları görür.
--  4. Süper admin notu ve WhatsApp anahtarı ayrı, kapalı tabloda durur.
--  5. Bir kayıt başka işletmenin müşterisine, personeline ya da hizmetine bağlanamaz.
--  6. Herkese açık uçlar yalnızca gereken alanları döner ve istek sınırına tabidir.
--  7. Deneme bitiş tarihi ve süper admin işlem geçmişi.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 0. Kolonlar
-- ---------------------------------------------------------------------
alter table public.staff add column if not exists allowed_tabs jsonb;
alter table public.clinics add column if not exists notes text;
alter table public.clinics add column if not exists trial_ends_at timestamptz;
alter table public.app_credentials add column if not exists password_changed_at timestamptz;
alter table public.app_credentials add column if not exists last_login_at timestamptz;
create index if not exists app_credentials_clinic_idx on public.app_credentials (clinic_id, staff_id);
create index if not exists payments_session_idx on public.payments (session_id);
create index if not exists payments_patient_idx on public.payments (patient_id);
create index if not exists sessions_patient_idx on public.sessions (patient_id);

-- Personel yetkileri ve hizmet-kişi atamaları tek yerde (kolonda) durur; ayarlardaki eski kopyalar
-- yalnızca kolon boşsa alınır, sonra silinir.
update public.staff s set allowed_tabs = m.tabs
from (
  select st.id, coalesce(
    case when jsonb_typeof(c.working_days) = 'object' then nullif(c.working_days -> 'staff_meta' -> st.id::text -> 'allowed_tabs', '[]'::jsonb) end,
    case when jsonb_typeof(c.working_schedule) = 'object' then nullif(c.working_schedule -> 'staff_meta' -> st.id::text -> 'allowed_tabs', '[]'::jsonb) end) tabs
  from public.staff st join public.clinics c on c.id = st.clinic_id) m
where m.id = s.id and jsonb_typeof(m.tabs) = 'array' and coalesce(s.allowed_tabs, '[]'::jsonb) in ('[]'::jsonb, 'null'::jsonb);
update public.treatments t set assigned_staff_ids = m.ids
from (
  select tr.id, coalesce(
    case when jsonb_typeof(c.working_days) = 'object' then nullif(c.working_days -> 'treatment_staff' -> tr.id::text, '[]'::jsonb) end,
    case when jsonb_typeof(c.working_schedule) = 'object' then nullif(c.working_schedule -> 'treatment_staff' -> tr.id::text, '[]'::jsonb) end) ids
  from public.treatments tr join public.clinics c on c.id = tr.clinic_id) m
where m.id = t.id and jsonb_typeof(m.ids) = 'array' and coalesce(t.assigned_staff_ids, '[]'::jsonb) in ('[]'::jsonb, 'null'::jsonb);
update public.clinics set working_days = working_days - 'staff_meta' - 'treatment_staff'
where jsonb_typeof(working_days) = 'object' and (working_days ? 'staff_meta' or working_days ? 'treatment_staff');
update public.clinics set working_schedule = working_schedule - 'staff_meta' - 'treatment_staff'
where jsonb_typeof(working_schedule) = 'object' and (working_schedule ? 'staff_meta' or working_schedule ? 'treatment_staff');

-- Süper admin notu ve WhatsApp anahtarı: işletme personeli okuyamaz.
-- clinics satırıyla aynı anda yazılabildiği için bağ transaction sonunda denetlenir.
create table if not exists public.clinic_private (
  clinic_id uuid primary key references public.clinics(id) on delete cascade deferrable initially deferred,
  admin_notes text,
  whatsapp_api_key text,
  updated_at timestamptz not null default now()
);
alter table public.clinic_private enable row level security;
revoke all on public.clinic_private from anon, authenticated;
-- Yazma yalnızca clinics üzerindeki tetikleyiciden. WhatsApp anahtarını süper admin de okuyamaz, yalnızca backend.
grant select (clinic_id, admin_notes, updated_at) on public.clinic_private to authenticated;
grant all on public.clinic_private to service_role;

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor text not null,
  action text not null,           -- olusturma | guncelleme | silme | sifre
  clinic_id uuid,                 -- silinen işletmenin kaydı da kalsın diye FK yok
  clinic_name text,
  detail jsonb
);
create index if not exists admin_audit_log_at_idx on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;
grant select on public.admin_audit_log to authenticated;
grant all on public.admin_audit_log to service_role;

create table if not exists public.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 1,
  primary key (bucket, window_start)
);
alter table public.rate_limits enable row level security;   -- politika yok
revoke all on public.rate_limits from anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Canlı oturum
-- ---------------------------------------------------------------------
-- Token'daki clinic_id / staff_id'nin bugünkü karşılığı. Satır dönmezse oturum geçersizdir.
create or replace function public._live_session()
returns table (clinic_id uuid, staff_id uuid, app_role text, tabs jsonb)
language sql stable security definer set search_path = public as $$
  with j as (
    select nullif(auth.jwt() ->> 'clinic_id', '')::uuid as cid,
           nullif(auth.jwt() ->> 'staff_id', '')::uuid as sid,
           coalesce(auth.jwt() ->> 'app_role', '') as claimed,
           coalesce((auth.jwt() ->> 'iat')::numeric, 0) as iat
  )
  select c.id, s.id,
    case when j.sid is null then 'owner' else coalesce(s.role, 'therapist') end,
    case
      when j.sid is null or s.role = 'admin' then '["*"]'::jsonb
      -- backend/lib/auth.js allowedTabsFor ile aynı: kolon, boşsa rol varsayılanı
      when jsonb_typeof(s.allowed_tabs) = 'array' and jsonb_array_length(s.allowed_tabs) > 0 then s.allowed_tabs
      else '["sessions", "patients", "requests"]'::jsonb
    end
  from j
  join public.clinics c on c.id = j.cid
  left join public.staff s on s.id = j.sid and s.clinic_id = c.id and coalesce(s.is_active, true)
  where c.status is distinct from 'pasif'
    and case when j.sid is null then j.claimed = 'owner' else s.id is not null end
    and exists (
      select 1 from public.app_credentials k
      where k.clinic_id = c.id and k.staff_id is not distinct from j.sid
        -- 10 sn: sunucu ile veritabanı saati arasındaki küçük fark
        and (k.password_changed_at is null or to_timestamp(j.iat) >= k.password_changed_at - interval '10 seconds')
    )
$$;
revoke all on function public._live_session() from public, anon, authenticated;

create or replace function public.current_clinic_id() returns uuid
language sql stable security definer set search_path = public as $$
  select clinic_id from public._live_session()
$$;

create or replace function public.current_app_role() returns text
language sql stable security definer set search_path = public as $$
  select case when auth.jwt() ->> 'app_role' = 'superadmin' then 'superadmin'
              else coalesce((select app_role from public._live_session()), '') end
$$;

create or replace function public.is_superadmin() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'app_role', '') = 'superadmin'
$$;

create or replace function public.is_clinic_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select public.current_app_role() in ('owner', 'admin')
$$;

-- Kullanıcının verilen bölümlerden en az birine yetkisi var mı?
create or replace function public.has_tab(variadic p_tabs text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select tabs ? '*' or tabs ?| p_tabs from public._live_session()), false)
$$;

grant execute on function public.current_clinic_id(), public.current_app_role(), public.is_superadmin(),
  public.is_clinic_manager(), public.has_tab(text[]) to anon, authenticated;

-- Şifre değişince o ana kadarki oturumlar düşer
create or replace function public.credentials_password_changed() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.password_hash is distinct from old.password_hash then
    new.password_changed_at := now();
  end if;
  return new;
end $$;
drop trigger if exists credentials_password_changed on public.app_credentials;
create trigger credentials_password_changed before insert or update on public.app_credentials
for each row execute function public.credentials_password_changed();

-- ---------------------------------------------------------------------
-- 2. clinics: korunan alanlar, gizli alanlar, deneme süresi, giriş e-postası, işlem geçmişi
-- ---------------------------------------------------------------------
create or replace function public.clinics_guard() returns trigger
language plpgsql as $$
declare k text;
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'authenticated' and not public.is_superadmin() then
    new.id            := old.id;
    new.status        := old.status;
    new.plan          := old.plan;
    new.email         := old.email;
    new.slug          := old.slug;
    new.password      := old.password;
    new.notes         := old.notes;
    new.trial_ends_at := old.trial_ends_at;
    new.created_at    := old.created_at;
    -- Eski kayıtlarda deneme bitişi JSON içinde de durur
    foreach k in array array['working_schedule', 'working_days'] loop
      if k = 'working_schedule' then
        new.working_schedule := public._keep_trial(old.working_schedule, new.working_schedule);
      else
        new.working_days := public._keep_trial(old.working_days, new.working_days);
      end if;
    end loop;
  end if;
  return new;
end $$;

create or replace function public._keep_trial(o jsonb, n jsonb) returns jsonb
language sql immutable as $$
  select case
    when jsonb_typeof(o) = 'object' and o ? 'trial_ends_at'
      then (case when jsonb_typeof(n) = 'object' then n else '{}'::jsonb end)
           || jsonb_build_object('trial_ends_at', o -> 'trial_ends_at')
    when jsonb_typeof(n) = 'object' then n - 'trial_ends_at'
    else n end
$$;

-- notes ve whatsapp_api_key kolonlarına yazılan değer clinic_private'a taşınır.
-- whatsapp_api_key kolonunda yalnızca maske kalır (•••• + son 4 hane); maske geri yazılırsa anahtar değişmez.
create or replace function public.clinics_private_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.notes is not null then
    insert into public.clinic_private as p (clinic_id, admin_notes) values (new.id, nullif(trim(new.notes), ''))
    on conflict (clinic_id) do update set admin_notes = excluded.admin_notes, updated_at = now();
    new.notes := null;
  end if;

  if new.whatsapp_api_key like '••••%' then
    new.whatsapp_api_key := case when tg_op = 'UPDATE' then old.whatsapp_api_key end;
  elsif coalesce(trim(new.whatsapp_api_key), '') <> '' then
    insert into public.clinic_private as p (clinic_id, whatsapp_api_key) values (new.id, trim(new.whatsapp_api_key))
    on conflict (clinic_id) do update set whatsapp_api_key = excluded.whatsapp_api_key, updated_at = now();
    new.whatsapp_api_key := '••••' || right(trim(new.whatsapp_api_key), 4);
  elsif tg_op = 'UPDATE' and old.whatsapp_api_key is not null then
    update public.clinic_private set whatsapp_api_key = null, updated_at = now() where clinic_id = new.id;
    new.whatsapp_api_key := null;
  end if;

  -- Deneme hesabının her zaman bir bitiş tarihi vardır; deneme bitince tarih kalkar
  if new.status = 'deneme' then
    new.trial_ends_at := coalesce(new.trial_ends_at, now() + interval '14 days');
  else
    new.trial_ends_at := null;
  end if;
  return new;
end $$;
revoke all on function public.clinics_private_fields() from public, anon, authenticated;
drop trigger if exists clinics_private_fields on public.clinics;
create trigger clinics_private_fields before insert or update on public.clinics
for each row execute function public.clinics_private_fields();

-- Mevcut kayıtlar: deneme bitişi JSON'dan kolona, notlar ve anahtarlar kapalı tabloya
update public.clinics
set trial_ends_at = coalesce(
  trial_ends_at,
  case when jsonb_typeof(working_days) = 'object' then nullif(working_days ->> 'trial_ends_at', '')::timestamptz end,
  case when jsonb_typeof(working_schedule) = 'object' then nullif(working_schedule ->> 'trial_ends_at', '')::timestamptz end)
where status = 'deneme' and trial_ends_at is null;
update public.clinics set notes = notes where notes is not null;
update public.clinics set whatsapp_api_key = whatsapp_api_key
where coalesce(whatsapp_api_key, '') <> '' and whatsapp_api_key not like '••••%';

-- İşletmenin e-postası değişince sahibin giriş e-postası da değişir (personeldeki kuralın aynısı)
create or replace function public.clinics_sync_credential_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if lower(trim(new.email)) is distinct from lower(trim(old.email)) then
    update public.app_credentials
    set email = lower(trim(new.email)), updated_at = now()
    where clinic_id = new.id and staff_id is null;
  end if;
  return new;
end $$;
revoke all on function public.clinics_sync_credential_email() from public, anon, authenticated;
drop trigger if exists clinics_sync_credential_email on public.clinics;
create trigger clinics_sync_credential_email after update of email on public.clinics
for each row execute function public.clinics_sync_credential_email();

-- Platform tarafındaki değişiklikler kaydedilir; işletmenin kendi ayar değişiklikleri kaydedilmez
create or replace function public.clinics_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_detail jsonb := '{}'::jsonb;
  o jsonb; n jsonb; k text;
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'authenticated' and not public.is_superadmin() then
    return null;
  end if;
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    foreach k in array array['name', 'slug', 'email', 'status', 'plan', 'trial_ends_at'] loop
      if o -> k is distinct from n -> k then
        v_detail := v_detail || jsonb_build_object(k, jsonb_build_array(o -> k, n -> k));
      end if;
    end loop;
    if v_detail = '{}'::jsonb then return null; end if;
  else
    v_detail := jsonb_build_object('status', coalesce(n, o) -> 'status', 'plan', coalesce(n, o) -> 'plan');
  end if;
  insert into public.admin_audit_log (actor, action, clinic_id, clinic_name, detail)
  values (
    case when public.is_superadmin() then coalesce(auth.jwt() ->> 'email', 'süper admin') else 'sunucu' end,
    case tg_op when 'INSERT' then 'olusturma' when 'UPDATE' then 'guncelleme' else 'silme' end,
    (coalesce(n, o) ->> 'id')::uuid, coalesce(n, o) ->> 'name', v_detail);
  return null;
end $$;
revoke all on function public.clinics_audit() from public, anon, authenticated;
drop trigger if exists clinics_audit on public.clinics;
create trigger clinics_audit after insert or update or delete on public.clinics
for each row execute function public.clinics_audit();

-- ---------------------------------------------------------------------
-- 3. Kayıtlar arası bağ aynı işletmede kalır
-- ---------------------------------------------------------------------
create or replace function public.check_same_clinic() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r jsonb := to_jsonb(new);
  v_bad boolean;
begin
  if new.clinic_id is null then return new; end if;
  select bool_or(x.clinic_id is distinct from new.clinic_id) into v_bad from (
    select clinic_id from public.patients   where id = nullif(r ->> 'patient_id', '')::uuid
    union all
    select clinic_id from public.treatments where id = nullif(r ->> 'treatment_id', '')::uuid
    union all
    select clinic_id from public.staff      where id = nullif(r ->> 'therapist_id', '')::uuid
    union all
    select clinic_id from public.sessions   where id = nullif(r ->> 'session_id', '')::uuid
  ) x;
  if v_bad then
    raise exception 'cross_clinic_reference' using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;
revoke all on function public.check_same_clinic() from public, anon, authenticated;

drop trigger if exists check_same_clinic on public.sessions;
create trigger check_same_clinic before insert or update of clinic_id, patient_id, treatment_id, therapist_id on public.sessions
for each row execute function public.check_same_clinic();
drop trigger if exists check_same_clinic on public.session_requests;
create trigger check_same_clinic before insert or update of clinic_id, patient_id, treatment_id, therapist_id on public.session_requests
for each row execute function public.check_same_clinic();
drop trigger if exists check_same_clinic on public.payments;
create trigger check_same_clinic before insert or update of clinic_id, patient_id, session_id on public.payments
for each row execute function public.check_same_clinic();

-- Randevu silinince tahsilat silinmez; para alınmıştır, müşterinin hesabında kalır
update public.payments p set patient_id = s.patient_id
from public.sessions s where p.patient_id is null and s.id = p.session_id;
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.payments'::regclass and contype = 'f' and confrelid = 'public.sessions'::regclass
      and confdeltype <> 'n'
  loop
    execute format('alter table public.payments drop constraint %I', c);
  end loop;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.payments'::regclass and contype = 'f' and confrelid = 'public.sessions'::regclass
  ) then
    alter table public.payments add constraint payments_session_id_fkey
      foreign key (session_id) references public.sessions(id) on delete set null;
  end if;
end $$;

-- Ödeme yetkisi olmayan personel, tahsilatı olan müşteriyi silemez (silme ödemeleri de götürür)
create or replace function public.patients_guard_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- pg_trigger_depth: işletmenin tamamı silinirken bu kural uygulanmaz
  if pg_trigger_depth() = 1 and current_setting('role', true) = 'authenticated'
     and not public.has_tab('payments')
     and exists (select 1 from public.payments where patient_id = old.id) then
    raise exception 'patient_has_payments' using errcode = 'insufficient_privilege';
  end if;
  return old;
end $$;
revoke all on function public.patients_guard_delete() from public, anon, authenticated;
drop trigger if exists patients_guard_delete on public.patients;
create trigger patients_guard_delete before delete on public.patients
for each row execute function public.patients_guard_delete();

-- ---------------------------------------------------------------------
-- 4. RLS politikaları: (select …) sayesinde yetki sorgu başına bir kez hesaplanır
-- ---------------------------------------------------------------------
drop policy if exists clinics_select on public.clinics;
create policy clinics_select on public.clinics for select to authenticated
  using (id = (select public.current_clinic_id()) or (select public.is_superadmin()));
drop policy if exists clinics_update on public.clinics;
create policy clinics_update on public.clinics for update to authenticated
  using ((id = (select public.current_clinic_id()) and (select public.is_clinic_manager())) or (select public.is_superadmin()))
  with check ((id = (select public.current_clinic_id()) and (select public.is_clinic_manager())) or (select public.is_superadmin()));

drop policy if exists staff_select on public.staff;
create policy staff_select on public.staff for select to authenticated
  using (clinic_id = (select public.current_clinic_id()));
drop policy if exists staff_write on public.staff;
create policy staff_write on public.staff for all to authenticated
  using (clinic_id = (select public.current_clinic_id()) and (select public.is_clinic_manager()))
  with check (clinic_id = (select public.current_clinic_id()) and (select public.is_clinic_manager()));

-- Tablo başına okuma / ekleme-değiştirme / silme yetkisi. '-' = işletmedeki herkes.
-- Müşteri, hizmet ve takvim adları her ekranda gerektiği için herkese okunur; para yalnızca yetkiliye.
do $$
declare
  t record;
  own text := 'clinic_id = (select public.current_clinic_id())';
  cond_read text; cond_write text; cond_delete text;
begin
  for t in
    select * from (values
      ('patients',         null,                   '''patients'', ''sessions'', ''requests''', '''patients'''),
      ('treatments',       null,                   '''treatments''',                           '''treatments'''),
      ('sessions',         null,                   '''sessions'', ''requests'', ''patients''', '''sessions'', ''requests'', ''patients'''),
      ('session_requests', null,                   '''requests'', ''sessions'', ''patients''', '''requests'', ''patients'''),
      ('payments',         '''payments'', ''reports''', '''payments''',                        '''payments''')
    ) v(tbl, r, w, d)
  loop
    cond_read   := own || case when t.r is null then '' else format(' and (select public.has_tab(%s))', t.r) end;
    cond_write  := own || format(' and (select public.has_tab(%s))', t.w);
    cond_delete := own || format(' and (select public.has_tab(%s))', t.d);
    execute format('drop policy if exists tenant_all on public.%I', t.tbl);
    execute format('drop policy if exists tenant_select on public.%I', t.tbl);
    execute format('drop policy if exists tenant_insert on public.%I', t.tbl);
    execute format('drop policy if exists tenant_update on public.%I', t.tbl);
    execute format('drop policy if exists tenant_delete on public.%I', t.tbl);
    execute format('create policy tenant_select on public.%I for select to authenticated using (%s)', t.tbl, cond_read);
    execute format('create policy tenant_insert on public.%I for insert to authenticated with check (%s)', t.tbl, cond_write);
    execute format('create policy tenant_update on public.%I for update to authenticated using (%s) with check (%s)', t.tbl, cond_write, cond_write);
    execute format('create policy tenant_delete on public.%I for delete to authenticated using (%s)', t.tbl, cond_delete);
  end loop;
end $$;

drop policy if exists clinic_private_admin on public.clinic_private;
create policy clinic_private_admin on public.clinic_private for select to authenticated
  using ((select public.is_superadmin()));
drop policy if exists admin_audit_read on public.admin_audit_log;
create policy admin_audit_read on public.admin_audit_log for select to authenticated
  using ((select public.is_superadmin()));

-- Süper admin özeti: kişisel veri dönmeden yalnızca sayılar
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_superadmin() then
    raise exception 'forbidden' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'patient_count', (select count(*) from public.patients),
    'session_count', (select count(*) from public.sessions),
    'clinics', coalesce((
      select jsonb_object_agg(c.id, jsonb_build_object(
        'staff', (select count(*) from public.staff s where s.clinic_id = c.id and coalesce(s.is_active, true)),
        'patients', (select count(*) from public.patients p where p.clinic_id = c.id),
        'sessions_30d', (select count(*) from public.sessions s where s.clinic_id = c.id and s.created_at > now() - interval '30 days'),
        'last_login_at', (select max(k.last_login_at) from public.app_credentials k where k.clinic_id = c.id)))
      from public.clinics c), '{}'::jsonb));
end $$;
revoke all on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;

-- ---------------------------------------------------------------------
-- 5. Herkese açık uçlar
-- ---------------------------------------------------------------------
-- Randevu sitesinin okuduğu ayarlar. Yeni bir ayar siteye gerekiyorsa buraya eklenir; liste dışı hiçbir şey dönmez.
create or replace function public._public_schedule(j jsonb) returns jsonb
language sql immutable as $$
  select case
    when jsonb_typeof(j) = 'object' then coalesce((
      select jsonb_object_agg(k, v) from jsonb_each(j) e(k, v)
      where k in ('sector_type', 'active_days', 'days', 'break_enabled', 'break_start', 'break_end',
                  'slot_interval', 'session_locations', 'custom_terms', 'modules')), '{}'::jsonb)
    when jsonb_typeof(j) = 'array' then j
  end
$$;

create or replace function public._public_clinic(c public.clinics) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'slug', c.slug, 'phone', c.phone,
    'city', c.city, 'district', c.district, 'address', c.address,
    'logo_url', c.logo_url, 'theme_color', c.theme_color,
    'work_start_time', c.work_start_time, 'work_end_time', c.work_end_time,
    'working_days', public._public_schedule(c.working_days),
    'working_schedule', public._public_schedule(c.working_schedule)
  )
$$;

create or replace function public.public_get_clinic(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select public._public_clinic(c)
  from public.clinics c
  where lower(c.slug) = lower(trim(p_slug)) and c.status is distinct from 'pasif'
  limit 1
$$;

-- İstemci adresi. Cloudflare'in yazdığı başlık ziyaretçi tarafından değiştirilemez; adres özetlenerek tutulur.
create or replace function public._client_key() returns text
language plpgsql stable security definer set search_path = public as $$
declare h jsonb;
begin
  h := nullif(current_setting('request.headers', true), '')::jsonb;
  return md5(coalesce(nullif(h ->> 'cf-connecting-ip', ''), nullif(trim(split_part(h ->> 'x-forwarded-for', ',', 1)), '')));
exception when others then
  return null;
end $$;

-- Pencere içindeki istek sayısını artırır; sınır aşıldıysa false. Anahtar yoksa sınır uygulanmaz.
create or replace function public._rate_ok(p_bucket text, p_limit int, p_window interval) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare v_hits int;
begin
  if p_bucket is null then return true; end if;
  insert into public.rate_limits as r (bucket, window_start)
  values (p_bucket, to_timestamp(floor(extract(epoch from now()) / extract(epoch from p_window)) * extract(epoch from p_window)))
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning hits into v_hits;
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_hits <= p_limit;
end $$;
revoke all on function public._client_key() from public, anon, authenticated;
revoke all on function public._rate_ok(text, int, interval) from public, anon, authenticated;
revoke all on function public._keep_trial(jsonb, jsonb) from public, anon;
grant execute on function public._keep_trial(jsonb, jsonb) to authenticated;

-- Telefonla sorgu: numara tarayarak "kimin kaydı var" listesi çıkarılamasın.
-- Sınırlar mobil operatörlerin ortak adresleri düşünülerek geniş tutuldu.
create or replace function public.public_lookup_by_phone(p_clinic_id uuid, p_phone text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_patient public.patients;
begin
  if length(v_digits) not between 10 and 13 then
    return jsonb_build_object('found', false);
  end if;
  if not public._rate_ok('lookup:' || public._client_key(), 30, interval '10 minutes')
     or not public._rate_ok('lookup-clinic:' || p_clinic_id::text, 300, interval '1 hour') then
    return jsonb_build_object('found', false, 'code', 'rate_limited');
  end if;

  select p.* into v_patient
  from public.patients p
  join public.clinics c on c.id = p.clinic_id and c.status is distinct from 'pasif'
  where p.clinic_id = p_clinic_id
    and regexp_replace(p.phone, '\D', '', 'g') like '%' || right(v_digits, 10)
  order by p.created_at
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
revoke all on function public.public_lookup_by_phone(uuid, text) from public;
grant execute on function public.public_lookup_by_phone(uuid, text) to anon, authenticated;

-- Siteden gelen randevu talepleri ve tanıtım formu. Hata fırlatmak işlemin tamamını geri alır,
-- yani talep için açılan müşteri kaydı da kalmaz.
create or replace function public.public_write_limits() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_role text := current_setting('role', true);
  r jsonb := to_jsonb(new);
begin
  if tg_table_name = 'session_requests' then
    if v_role = 'anon' and not (
      public._rate_ok('booking:' || public._client_key(), 20, interval '1 hour')
      and public._rate_ok('booking-clinic:' || (r ->> 'clinic_id'), 60, interval '1 hour')
    ) then
      raise exception 'rate_limited' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- demo_requests
  new.full_name   := left(trim(new.full_name), 100);
  new.clinic_name := left(trim(new.clinic_name), 150);
  new.phone       := left(trim(new.phone), 25);
  new.email       := left(trim(new.email), 150);
  new.city        := left(trim(new.city), 80);
  new.plan        := left(trim(new.plan), 40);
  new.notes       := left(new.notes, 2000);
  if v_role in ('anon', 'authenticated') and not public.is_superadmin() and not (
    public._rate_ok('demo:' || public._client_key(), 5, interval '1 hour')
    and public._rate_ok('demo-all', 100, interval '1 hour')
  ) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.public_write_limits() from public, anon, authenticated;
drop trigger if exists public_write_limits on public.session_requests;
create trigger public_write_limits before insert on public.session_requests
for each row execute function public.public_write_limits();
drop trigger if exists public_write_limits on public.demo_requests;
create trigger public_write_limits before insert on public.demo_requests
for each row execute function public.public_write_limits();

-- ---------------------------------------------------------------------
-- 6. demo-klinik'in ayarlarında biriken eski tanıtım talepleri asıl tabloya
-- ---------------------------------------------------------------------
insert into public.demo_requests (full_name, clinic_name, phone, email, city, plan, notes, status, admin_notes, created_at)
select coalesce(nullif(x ->> 'full_name', ''), nullif(x ->> 'contact_name', ''), 'Bilinmiyor'),
       coalesce(nullif(x ->> 'clinic_name', ''), 'Bilinmiyor'), coalesce(x ->> 'phone', ''),
       x ->> 'email', x ->> 'city', x ->> 'plan', x ->> 'notes',
       coalesce(nullif(x ->> 'status', ''), 'bekliyor'), x ->> 'admin_notes',
       coalesce(nullif(x ->> 'created_at', '')::timestamptz, now())
from public.clinics c
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(c.working_days) = 'object' and jsonb_typeof(c.working_days -> 'demo_requests') = 'array'
       then c.working_days -> 'demo_requests' else '[]'::jsonb end) x
where not exists (
  select 1 from public.demo_requests d
  where d.phone = coalesce(x ->> 'phone', '') and d.created_at = nullif(x ->> 'created_at', '')::timestamptz);
update public.clinics set working_days = working_days - 'demo_requests'
where jsonb_typeof(working_days) = 'object' and working_days ? 'demo_requests';
update public.clinics set working_schedule = working_schedule - 'demo_requests'
where jsonb_typeof(working_schedule) = 'object' and working_schedule ? 'demo_requests';

commit;
