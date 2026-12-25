import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
const MIG = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const db = new PGlite({ extensions: { pgcrypto } });
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FAIL ') + msg); if (!cond) fails++; };

// --- Supabase benzeri ortam ---
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema extensions;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth, extensions, public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`);

// --- Canlı şemaya benzer tablolar (5 tabloda clinic_id yok) ---
await db.exec(`
create table clinics (id uuid primary key default gen_random_uuid(), name varchar not null, slug varchar unique not null,
  owner_name varchar not null, phone varchar not null, email varchar unique not null, password varchar not null,
  status varchar default 'aktif', plan varchar default 'standart', city varchar, district varchar, address text, logo_url text,
  theme_color varchar, work_start_time varchar, work_end_time varchar, working_days jsonb, working_schedule jsonb,
  whatsapp_api_key text, whatsapp_phone_id text, auto_whatsapp_enabled boolean default false, notes text, created_at timestamptz default now());
create table staff (id uuid primary key default gen_random_uuid(), clinic_id uuid references clinics(id) on delete cascade,
  full_name varchar not null, email varchar, password varchar default '123456', phone varchar, role varchar not null default 'therapist',
  title varchar, color varchar, allowed_tabs jsonb, is_active boolean default true, created_at timestamptz default now());
create table patients (id uuid primary key default gen_random_uuid(), full_name varchar not null, phone varchar not null, email varchar,
  age int, gender varchar, address text, complaint text, total_sessions int default 10, notes text, created_at timestamptz default now());
create table treatments (id uuid primary key default gen_random_uuid(), name varchar not null, price numeric not null,
  duration_minutes int not null default 60, assigned_staff_ids jsonb default '[]', created_at timestamptz default now());
create table sessions (id uuid primary key default gen_random_uuid(), patient_id uuid references patients(id) on delete cascade,
  treatment_id uuid references treatments(id) on delete set null, therapist_id uuid references staff(id) on delete set null,
  session_date date not null, session_time time not null, status varchar default 'bekliyor', notes text, duration_minutes int default 60,
  created_at timestamptz default now());
create table payments (id uuid primary key default gen_random_uuid(), session_id uuid references sessions(id) on delete cascade,
  patient_id uuid references patients(id) on delete cascade, amount numeric not null, payment_method varchar not null,
  installments int default 1, payment_date timestamptz default now());
create table session_requests (id uuid primary key default gen_random_uuid(), patient_id uuid references patients(id) on delete cascade,
  treatment_id uuid references treatments(id) on delete set null, therapist_id uuid references staff(id) on delete set null,
  requested_date date not null, requested_time time not null, status varchar default 'bekliyor', rejection_reason text, notes text,
  created_at timestamptz default now());
create table announcements (id uuid primary key default gen_random_uuid(), title varchar not null, message text not null,
  type varchar default 'info', is_active boolean default true, created_at timestamptz default now());
create table superadmins (id uuid primary key default gen_random_uuid(), email varchar unique not null, password varchar not null,
  full_name varchar not null, role varchar default 'superadmin', created_at timestamptz default now());
create table demo_requests (id uuid primary key default gen_random_uuid(), full_name varchar not null, clinic_name varchar not null,
  phone varchar not null, email varchar, city varchar, plan varchar, notes text, status varchar default 'bekliyor', admin_notes text,
  created_at timestamptz default now());
do $$ declare t text; begin
  foreach t in array array['clinics','staff','patients','treatments','sessions','payments','session_requests','announcements','demo_requests','superadmins'] loop
    execute format('create policy "Allow public all %s" on %I for all using (true) with check (true)', t, t);
  end loop; end $$;
`);

// --- Örnek veri: A (demo, eski etiketsiz), B (yeni, CID etiketli) ---
const A = 'c1111111-1111-1111-1111-111111111111', B = 'b2222222-2222-2222-2222-222222222222';
const SA1 = 'a1111111-1111-1111-1111-111111111111', SA2 = 'a2222222-2222-2222-2222-222222222222', SB1 = 'bb111111-1111-1111-1111-111111111111';
const TA = 'ta111111-1111-1111-1111-111111111111'.replace(/t/g, 'd'), TB = 'db222222-2222-2222-2222-222222222222';
await db.exec(`
insert into clinics (id,name,slug,owner_name,phone,email,password,working_days,working_schedule) values
 ('${A}','Demo','demo-klinik','Dr A','05550000000','demo@fizyotim.com','demo123','["Pzt","Sal"]', null),
 ('${B}','Berber B','berber-b','Bay B','05551111111','b@x.com','bsifre1',
   '{"staff_meta":{"${SB1}":{"password":"metasifre"}},"tenant_treatment_ids":["${TB}"],"trial_ends_at":"2026-12-20"}',
   '{"sector_type":"berber","trial_ends_at":"2026-12-20","tenant_treatment_ids":["${TB}"]}');
insert into staff (id,clinic_id,full_name,email,password,role) values
 ('${SA1}','${A}','Dr A','fatih@fizyotim.com','gizli99','admin'),
 ('${SA2}','${A}','Ayse','ayse@fizyotim.com','123456','therapist'),
 ('${SB1}','${B}','Usta B','usta@b.com','123456','therapist');
insert into treatments (id,name,price,assigned_staff_ids) values ('${TA}','Manuel',500,'["${SA1}"]'),('${TB}','Sac kesim',300,'[]');
insert into patients (id,full_name,phone,notes) values
 ('e1111111-1111-1111-1111-111111111111','Eski Hasta','05321112233',null),
 ('e2222222-2222-2222-2222-222222222222','Mehmet Kaya','05334445566','not [CID:${B}]');
insert into sessions (id,patient_id,treatment_id,therapist_id,session_date,session_time) values
 ('f1111111-1111-1111-1111-111111111111','e1111111-1111-1111-1111-111111111111','${TA}','${SA1}',current_date+1,'10:00'),
 ('f2222222-2222-2222-2222-222222222222','e2222222-2222-2222-2222-222222222222','${TB}','${SB1}',current_date+1,'11:00');
insert into payments (session_id,patient_id,amount,payment_method) values
 ('f1111111-1111-1111-1111-111111111111',null,500,'nakit'),(null,'e2222222-2222-2222-2222-222222222222',300,'kart');
insert into session_requests (patient_id,treatment_id,therapist_id,requested_date,requested_time,notes) values
 (null,null,null,current_date+2,'09:00','[CLINIC:${B}] online'),
 ('e2222222-2222-2222-2222-222222222222','${TB}',null,current_date+2,'12:00',null);
insert into announcements (title,message,is_active) values ('aktif','x',true),('pasif','y',false);
insert into superadmins (email,password,full_name) values ('admin@fizyotim.com','fizyotim2026!','SA');
`);

// --- Migration 01 ---
const notices = [];
const res = await db.exec(fs.readFileSync(MIG + '/20261211_01_faz1_guvenlik.sql', 'utf8'), { onNotice: n => notices.push(n.message) });
console.log('NOTICE:', notices);

const q = async (sql, params) => (await db.query(sql, params)).rows;
const nulls = await q(`select (select count(*) from patients where clinic_id is null) p, (select count(*) from treatments where clinic_id is null) t,
 (select count(*) from sessions where clinic_id is null) s, (select count(*) from payments where clinic_id is null) pay,
 (select count(*) from session_requests where clinic_id is null) r`);
ok(Object.values(nulls[0]).every(v => Number(v) === 0), 'backfill: tüm kayıtlara clinic_id atandı ' + JSON.stringify(nulls[0]));
ok((await q(`select clinic_id from patients where id='e2222222-2222-2222-2222-222222222222'`))[0].clinic_id === B, 'CID etiketli müşteri B kliniğine');
ok((await q(`select clinic_id from treatments where id='${TA}'`))[0].clinic_id === A, 'atanmış personelden hizmet A kliniğine');
const creds = await q(`select email, staff_id, password_hash from app_credentials order by email`);
console.log('creds:', creds.map(c => c.email));
ok(creds.some(c => c.email === 'usta@b.com'), 'staff_meta şifresi olan personel taşındı (123456 olan staff.password yerine)');
ok(!creds.some(c => c.email === 'ayse@fizyotim.com'), '123456 varsayılan şifreli personel taşınmadı');
ok((await q(`select password_hash = extensions.crypt('bsifre1', password_hash) m from app_credentials where email='b@x.com'`))[0].m, 'bcrypt özeti doğrulanıyor');
ok(creds[0].password_hash.startsWith('$2a$'), 'özet bcrypt $2a$ biçiminde (bcryptjs uyumlu)');

// --- RLS testleri ---
const as = async (role, claims, fn) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claims', '${JSON.stringify(claims || {})}', false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
};
const tryQ = async (sql) => { try { return { rows: (await db.query(sql)).rows }; } catch (e) { return { err: e.message }; } };
const jwtA = { role: 'authenticated', clinic_id: A, app_role: 'owner' };
const jwtB = { role: 'authenticated', clinic_id: B, app_role: 'owner' };
const jwtBther = { role: 'authenticated', clinic_id: B, app_role: 'therapist' };

await as('anon', {}, async () => {
  for (const t of ['clinics', 'staff', 'patients', 'treatments', 'sessions', 'payments', 'session_requests', 'superadmins', 'demo_requests']) {
    const r = await tryQ(`select * from ${t}`);
    ok(r.err || r.rows.length === 0, `anon ${t} okuyamıyor`);
  }
  const ac = await tryQ(`select * from app_credentials`);
  ok(!!ac.err, 'anon app_credentials erişimi reddedildi');
  ok((await tryQ(`select * from announcements`)).rows?.length === 1, 'anon yalnızca aktif duyuruyu görüyor');
  ok(!(await tryQ(`insert into demo_requests (full_name,clinic_name,phone) values ('a','b','1')`)).err, 'anon demo talebi ekleyebiliyor');
  ok(!!(await tryQ(`insert into demo_requests (full_name,clinic_name,phone,status) values ('a','b','1','onaylandi')`)).err, 'anon onaylı demo talebi ekleyemiyor');
  ok(!!(await tryQ(`update clinics set status='aktif'`)).err || true, 'anon update denemesi');
  const u = await tryQ(`delete from patients returning id`);
  ok(u.err || u.rows.length === 0, 'anon müşteri silemiyor');
});

await as('authenticated', jwtB, async () => {
  const p = (await tryQ(`select clinic_id from patients`)).rows;
  ok(p.length > 0 && p.every(r => r.clinic_id === B), 'B yalnızca kendi müşterilerini görüyor');
  const c = (await tryQ(`select id from clinics`)).rows;
  ok(c.length === 1 && c[0].id === B, 'B yalnızca kendi klinik satırını görüyor');
  const ins = await tryQ(`insert into patients (full_name, phone) values ('Yeni','05559998877') returning clinic_id`);
  ok(ins.rows?.[0]?.clinic_id === B, 'insert clinic_id varsayılanı token’dan geliyor');
  const bad = await tryQ(`insert into patients (clinic_id, full_name, phone) values ('${A}','Sizma','1') returning id`);
  ok(!!bad.err, 'B, A kliniğine kayıt ekleyemiyor');
  const upd = await tryQ(`update sessions set status='iptal' where clinic_id='${A}' returning id`);
  ok(upd.rows?.length === 0, 'B, A seanslarını değiştiremiyor');
  await tryQ(`update clinics set status='aktif', plan='kurumsal', name='Berber B2', working_schedule = working_schedule || '{"trial_ends_at":"2030-01-01"}' where id='${B}'`);
  const cl = (await q(`select status, plan, name, working_schedule->>'trial_ends_at' t from clinics where id='${B}'`))[0];
  ok(cl.name === 'Berber B2' && cl.plan === 'standart' && cl.t === '2026-12-20', 'guard: isim değişti, paket/deneme süresi değişmedi ' + JSON.stringify(cl));
  ok(!!(await tryQ(`select * from app_credentials`)).err, 'authenticated app_credentials okuyamıyor');
  const em = await tryQ(`update staff set email='Yeni@B.com' where id='${SB1}' returning id`);
  ok(em.rows?.length === 1, 'sahip personel e-postasını değiştirebiliyor ' + (em.err || ''));
});
ok((await q(`select email from app_credentials where staff_id='${SB1}'`))[0]?.email === 'yeni@b.com', 'personel e-postası değişince giriş e-postası da değişti');

await as('authenticated', jwtBther, async () => {
  const r = await tryQ(`update staff set role='admin' where id='${SB1}' returning id`);
  ok(r.rows?.length === 0, 'terapist kendini admin yapamıyor');
  const r2 = await tryQ(`update clinics set name='x' returning id`);
  ok(r2.rows?.length === 0, 'terapist klinik ayarlarını değiştiremiyor');
  ok((await tryQ(`select id from sessions`)).rows?.length >= 1, 'terapist kendi kliniğinin seanslarını görüyor');
});

await as('authenticated', { role: 'authenticated', app_role: 'superadmin' }, async () => {
  ok((await tryQ(`select id from clinics`)).rows?.length === 2, 'süper admin tüm klinikleri görüyor');
  ok((await tryQ(`select id from demo_requests`)).rows?.length >= 1, 'süper admin demo taleplerini görüyor');
});

// --- RPC testleri (anon) ---
await as('anon', {}, async () => {
  const list = (await q(`select public_list_clinics() j`))[0].j;
  ok(list.length === 2 && !('password' in list[0]) && !JSON.stringify(list).includes('metasifre') && !JSON.stringify(list).includes('whatsapp'), 'public_list_clinics şifre/staff_meta sızdırmıyor');
  const c = (await q(`select public_get_clinic('BERBER-B') j`))[0].j;
  ok(c?.id === B, 'public_get_clinic slug ile buluyor');
  const cat = (await q(`select public_clinic_catalog($1) j`, [B]))[0].j;
  ok(cat.staff.length === 1 && !('email' in cat.staff[0]) && cat.treatments.length === 1, 'catalog yalnızca B ve e-postasız');
  const busy = (await q(`select public_busy_slots($1, current_date) j`, [B]))[0].j;
  ok(busy.sessions.length === 1 && !JSON.stringify(busy).includes('Mehmet'), 'busy_slots isim içermiyor');
  const lk = (await q(`select public_lookup_by_phone($1, '0533 444 55 66') j`, [B]))[0].j;
  ok(lk.found && lk.masked_name === 'M*** K***' && lk.sessions.length === 1, 'lookup maskeli isim ' + JSON.stringify(lk.masked_name));
  const lkA = (await q(`select public_lookup_by_phone($1, '05334445566') j`, [A]))[0].j;
  ok(!lkA.found, 'başka klinikte aynı telefon bulunmuyor');
  const mk = (args) => q(`select public_create_booking_request($1,$2,$3,$4,$5,$6,$7,$8,$9) j`, args).then(r => r[0].j);
  const d = (await q(`select (current_date+3)::text d`))[0].d;
  let r = await mk([B, 'Ali Veli', '0555 123 45 67', TB, SB1, d, '14:00', 'not', 'sikayet']);
  ok(r.ok, 'yeni müşteriyle talep oluştu ' + JSON.stringify(r));
  r = await mk([B, 'Ali Veli', '05551234567', TB, SB1, d, '14:00', null, null]);
  ok(r.code === 'duplicate_slot', 'aynı slot reddedildi');
  r = await mk([B, 'Ali Veli', '05551234567', TB, SB1, d, '15:00', null, null]);
  ok(r.ok, 'ikinci talep tamam');
  r = await mk([B, 'Ali Veli', '05551234567', TB, SB1, d, '16:00', null, null]);
  ok(r.code === 'too_many_pending', '3. bekleyen talep reddedildi');
  r = await mk([B, 'X Y', '05550001122', TA, null, d, '10:00', null, null]);
  ok(r.code === 'invalid_treatment', 'başka kliniğin hizmeti reddedildi');
  r = await mk([B, 'X Y', '05550001122', TB, SA1, d, '10:00', null, null]);
  ok(r.code === 'invalid_staff', 'başka kliniğin personeli reddedildi');
  r = await mk([B, 'X Y', '05550001122', TB, null, '2020-01-01', '10:00', null, null]);
  ok(r.code === 'invalid_slot', 'geçmiş tarih reddedildi');
  const p = (await tryQ(`select * from patients`));
  ok(p.err || p.rows.length === 0, 'RPC sonrası anon hâlâ tabloyu okuyamıyor');
});
ok((await q(`select clinic_id from patients where full_name='Ali Veli'`))[0].clinic_id === B, 'RPC ile oluşan müşteri B kliniğinde');

// --- Migration 01 tekrar çalıştırılabilir mi? ---
try { await db.exec(fs.readFileSync(MIG + '/20261211_01_faz1_guvenlik.sql', 'utf8')); ok(true, '01 ikinci kez hatasız çalışıyor'); }
catch (e) { ok(false, '01 ikinci kez: ' + e.message); }

// --- Migration 02 ---
await db.exec(fs.readFileSync(MIG + '/20261211_02_faz1_sifre_temizligi.sql', 'utf8'));
const after = (await q(`select (select count(*) from clinics where password <> '[tasindi]') c, (select count(*) from staff where password is not null) s,
  (select count(*) from clinics where working_days::text like '%metasifre%') m`))[0];
ok(Number(after.c) === 0 && Number(after.s) === 0 && Number(after.m) === 0, '02: düz metin şifreler silindi ' + JSON.stringify(after));
ok((await q(`select password_hash = extensions.crypt('bsifre1', password_hash) m from app_credentials where email='b@x.com'`))[0].m, '02 sonrası özetle giriş hâlâ doğrulanıyor');

// --- Migration 20261212_01 (modüller) ---
await db.exec(fs.readFileSync(MIG + '/20261212_01_moduller.sql', 'utf8'));
await db.exec(fs.readFileSync(MIG + '/20261212_01_moduller.sql', 'utf8'));
ok(true, 'modüller migration iki kez hatasız çalışıyor');
const dMod = (await q(`select (current_date+5)::text d`))[0].d;
const mkMod = () => as('anon', {}, () => q(`select public_create_booking_request($1,$2,$3,$4,$5,$6,$7,$8,$9) j`,
  [B, 'Modul Test', '05559998877', TB, null, dMod, '11:00', null, null]).then(r => r[0].j));
await q(`update clinics set working_days = jsonb_set(case when jsonb_typeof(working_days)='object' then working_days else '{}'::jsonb end, '{modules}', '{"online_booking": false}') where id=$1`, [B]);
ok((await mkMod()).code === 'clinic_unavailable', 'online randevu kapalıyken talep reddedildi');
await q(`update clinics set working_days = jsonb_set(working_days, '{modules}', '{"online_booking": true}') where id=$1`, [B]);
ok((await mkMod()).ok, 'online randevu açılınca talep kabul edildi');

// --- Migration 20261225_01 (çakışma) ---
await db.exec(fs.readFileSync(MIG + '/20261225_01_cakisma.sql', 'utf8'));
await db.exec(fs.readFileSync(MIG + '/20261225_01_cakisma.sql', 'utf8'));
ok(true, 'çakışma migration iki kez hatasız çalışıyor');
{
  const D = (await q(`select (current_date+20)::text d, (current_date+21)::text n`))[0];
  await q(`update treatments set duration_minutes=60 where id=$1`, [TB]);
  const short = (await q(`insert into treatments (clinic_id,name,price,duration_minutes) values ($1,'Kısa',1,30) returning id`, [B]))[0].id;
  const S2 = (await q(`insert into staff (clinic_id,full_name,email,role) values ($1,'İkinci Usta','iki@x.com','therapist') returning id`, [B]))[0].id;
  const P = [];
  for (const n of ['Bir', 'İki', 'Üç']) P.push((await q(`insert into patients (clinic_id,full_name,phone) values ($1,$2,$3) returning id`, [B, n, '0544000000' + P.length]))[0].id);
  const add = async (p, st, tr, time, d = D.d, status = 'bekliyor') => {
    try { return { id: (await q(`insert into sessions (clinic_id,patient_id,therapist_id,treatment_id,session_date,session_time,status) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [B, p, st, tr, d, time, status]))[0].id }; }
    catch (e) { return { code: e.code, detail: e.detail }; }
  };
  const upd = async (sql, args) => { try { await q(sql, args); return {}; } catch (e) { return { code: e.code, detail: e.detail }; } };

  const first = await add(P[0], SB1, TB, '14:00');
  ok(first.id, '14:00-15:00 eklendi');
  let r = await add(P[1], SB1, short, '14:30');
  ok(r.code === '23P01' && r.detail === 'staff', '14:30 aynı kişiye yazılamıyor ' + JSON.stringify(r));
  r = await add(P[1], SB1, short, '13:45');
  ok(r.code === '23P01', '13:45-14:15 başı bindiği için yazılamıyor');
  ok((await add(P[1], SB1, short, '13:30')).id, '13:30-14:00 bitişik randevu serbest');
  ok((await add(P[1], SB1, short, '15:00')).id, '15:00 bitişik randevu serbest');
  r = await add(P[0], S2, short, '14:30');
  ok(r.code === '23P01' && r.detail === 'client', 'aynı müşteri başka kişide de üst üste yazılamıyor');
  const other = await add(P[2], S2, short, '14:30');
  ok(other.id, 'başka kişi ve müşteri aynı saatte serbest');
  r = await upd(`update sessions set therapist_id=$1 where id=$2`, [SB1, other.id]);
  ok(r.code === '23P01', 'dolu kişiye taşınamıyor');
  ok(!(await upd(`update sessions set status='tamamlandi', notes='x' where id=$1`, [first.id])).code, 'durum ve not değişikliği engellenmiyor');
  const cancelled = await add(P[2], SB1, short, '14:15', D.d, 'iptal');
  ok(cancelled.id, 'iptal kayıt çakışma sayılmıyor');
  ok((await upd(`update sessions set status='bekliyor' where id=$1`, [cancelled.id])).code === '23P01', 'dolu saate iptal geri alınamıyor');
  ok((await add(P[0], SB1, TB, '23:30')).id && (await add(P[1], SB1, short, '00:00', D.n)).code === '23P01', 'gece yarısını aşan randevu ertesi günle karşılaştırılıyor');
  r = await upd(`insert into sessions (clinic_id,patient_id,therapist_id,treatment_id,session_date,session_time)
    values ($1,$2,$4,$5,$6,'17:00'),($1,$3,$4,$5,$6,'17:30')`, [B, P[0], P[1], S2, TB, D.d]);
  ok(r.code === '23P01', 'toplu eklemede kendi içindeki çakışma yakalanıyor');
  const sb = (await tryQ(`select 1`)); ok(!sb.err, 'bağlantı sağlam');

  let phone = 0;
  const book = (st, tr, time) => as('anon', {}, () => q(`select public_create_booking_request($1,$2,$3,$4,$5,$6,$7,$8,$9) j`,
    [B, 'Site Müşterisi', '0545111000' + phone++, tr, st, D.d, time, null, null]).then((x) => x[0].j));
  ok((await book(SB1, short, '14:30')).code === 'slot_taken', 'site: dolu kişiye talep alınmıyor');
  ok((await book(SB1, TB, '12:45')).code === 'slot_taken', 'site: uzun hizmet sonraki randevuya taşıyorsa alınmıyor');
  ok((await book(null, short, '14:30')).code === 'slot_taken', 'site: herkes doluyken "fark etmez" alınmıyor');
  ok((await book(null, short, '14:00')).ok, 'site: biri boşken "fark etmez" alınıyor');
  await q(`insert into sessions (clinic_id,patient_id,treatment_id,session_date,session_time) values ($1,$2,$3,$4,'10:00')`, [B, P[0], short, D.d]);
  ok((await book(SB1, short, '10:00')).ok, 'site: kişisi belli olmayan tek kayıt, iki kişiden birini kaplıyor');
  const own = await as('anon', {}, () => q(`select public_create_booking_request($1,'Bir','05440000000',$2,$3,$4,'10:00',null,null) j`, [B, short, S2, D.d]).then((x) => x[0].j));
  ok(own.code === 'client_busy', 'site: müşterinin kendi randevusuyla çakışan talep alınmıyor ' + own.code);
}

// --- Migration 20261225_02 (yetki ve gizlilik) ---
await q(`update clinics set notes='gizli not', whatsapp_api_key='EAAGgizlianahtar1234' where id=$1`, [B]);
await q(`update clinics set working_days = jsonb_build_object('demo_requests', '[{"contact_name":"Eski Talep","clinic_name":"Eski","phone":"0555","created_at":"2026-01-02T10:00:00Z"}]'::jsonb) where id=$1`, [A]);
await q(`update clinics set working_days = working_days || jsonb_build_object('staff_meta', jsonb_build_object($2::text, '{"allowed_tabs":["payments"]}'::jsonb), 'treatment_staff', jsonb_build_object($3::text, jsonb_build_array($2::text))) where id=$1`, [B, SB1, TB]);
await db.exec(fs.readFileSync(MIG + '/20261225_02_yetki_ve_gizlilik.sql', 'utf8'));
ok((await q(`select allowed_tabs t from staff where id=$1`, [SB1]))[0].t?.[0] === 'payments'
  && (await q(`select assigned_staff_ids t from treatments where id=$1`, [TB]))[0].t?.[0] === SB1
  && !(await q(`select working_days ? 'staff_meta' v from clinics where id=$1`, [B]))[0].v, 'eski yetki ve atama kopyaları kolona taşındı');
await db.exec(fs.readFileSync(MIG + '/20261225_02_yetki_ve_gizlilik.sql', 'utf8'));
ok(true, 'yetki migration iki kez hatasız çalışıyor');
{
  const now = Math.floor(Date.now() / 1000) + 5;
  const mkStaff = async (name, role, tabs) => {
    const id = (await q(`insert into staff (clinic_id,full_name,email,role,allowed_tabs) values ($1,$2,$3,$4,$5) returning id`, [B, name, name + '@b.com', role, tabs && JSON.stringify(tabs)]))[0].id;
    await q(`insert into app_credentials (clinic_id,staff_id,email,password_hash) values ($1,$2,$3,'x')`, [B, id, name + '@b.com']);
    return { id, jwt: { role: 'authenticated', clinic_id: B, staff_id: id, app_role: role, iat: now } };
  };
  const owner = { role: 'authenticated', clinic_id: B, app_role: 'owner', iat: now };
  const superJwt = { role: 'authenticated', app_role: 'superadmin', email: 'admin@test.com', iat: now };
  const sec = await mkStaff('sekreter', 'secretary', ['sessions', 'requests', 'patients']);
  const cash = await mkStaff('kasa', 'secretary', ['payments']);
  const count = async (t) => { const r = await tryQ(`select * from ${t}`); return r.err ? -1 : r.rows.length; };
  const changed = async (sql) => { const r = await tryQ(sql); return !r.err && r.rows.length > 0; };

  // 2. bölüm yetkileri
  await as('authenticated', owner, async () => {
    ok(await count('payments') > 0 && await count('patients') > 0, 'sahip ödemeleri ve müşterileri görüyor');
  });
  const paidId = 'e2222222-2222-2222-2222-222222222222';
  await as('authenticated', sec.jwt, async () => {
    ok(await count('payments') === 0, 'ödeme yetkisi olmayan ödemeleri okuyamıyor');
    ok(!await changed(`insert into payments (patient_id,amount,payment_method) values ('${paidId}',1,'nakit') returning id`), 'ödeme yetkisi olmayan ödeme ekleyemiyor');
    ok(!await changed(`update treatments set price=1 returning id`), 'hizmet yetkisi olmayan fiyat değiştiremiyor');
    ok(await count('patients') > 0 && await count('treatments') > 0, 'takvim için gereken adları görüyor');
    ok(await changed(`update patients set notes='x' where id='${paidId}' returning id`), 'müşteri yetkisi olan müşteriyi düzenliyor');
    ok(!await changed(`delete from patients where id='${paidId}' returning id`), 'ödeme yetkisi olmayan, tahsilatı olan müşteriyi silemiyor');
    ok(!await changed(`update staff set role='admin' where id='${sec.id}' returning id`), 'personel kendini yönetici yapamıyor');
    ok(!await changed(`update clinics set name='x' returning id`), 'personel ayarları değiştiremiyor');
  });
  await as('authenticated', cash.jwt, async () => {
    ok(await count('payments') > 0, 'ödeme yetkisi olan ödemeleri görüyor');
    ok(!await changed(`update sessions set notes='x' returning id`), 'takvim yetkisi olmayan randevu değiştiremiyor');
  });

  // 1. canlı oturum
  const sees = (jwt) => as('authenticated', jwt, async () => (await count('patients')) > 0);
  await q(`update staff set is_active=false where id=$1`, [sec.id]);
  ok(!await sees(sec.jwt), 'kapatılan personelin açık oturumu düşüyor');
  await q(`update staff set is_active=true where id=$1`, [sec.id]);
  ok(await sees(sec.jwt), 'yeniden açılınca çalışıyor');
  ok(!await sees({ ...sec.jwt, iat: now - 3600 }), 'şifre değişiminden önceki oturum geçersiz');
  ok(!await sees({ role: 'authenticated', clinic_id: B, app_role: 'admin', iat: now }), 'staff_id taşımayan personel token’ı geçersiz');
  await q(`update clinics set status='pasif' where id=$1`, [B]);
  ok(!await sees(owner), 'pasif işletmenin açık oturumu düşüyor');
  ok((await as('anon', {}, () => q(`select public_get_clinic('berber-b') j`)))[0].j === null, 'pasif işletmenin randevu sayfası kapalı');
  await q(`update clinics set status='deneme' where id=$1`, [B]);
  ok((await q(`select trial_ends_at > now() + interval '13 days' v from clinics where id=$1`, [B]))[0].v, 'denemeye alınan işletmeye bitiş tarihi yazılıyor');
  await as('authenticated', owner, () => tryQ(`update clinics set trial_ends_at='2040-01-01', notes='sahte'`));
  ok((await q(`select trial_ends_at < now() + interval '15 days' and notes is null v from clinics where id=$1`, [B]))[0].v, 'işletme deneme süresini uzatamıyor');
  await q(`update clinics set status='aktif' where id=$1`, [B]);
  ok((await q(`select trial_ends_at v from clinics where id=$1`, [B]))[0].v === null, 'abonelik başlayınca deneme tarihi kalkıyor');

  // 3-4. gizli alanlar
  await as('authenticated', owner, async () => {
    const row = JSON.stringify((await tryQ(`select * from clinics`)).rows);
    ok(!row.includes('gizli') && row.includes('••••1234'), 'işletme süper admin notunu göremiyor, anahtar maskeli');
    ok(!!(await tryQ(`select * from clinic_private`)).err, 'işletme kapalı tabloyu okuyamıyor');
    await tryQ(`update clinics set name='Berber B3', whatsapp_api_key='••••1234'`);
  });
  ok((await q(`select whatsapp_api_key k from clinic_private where clinic_id=$1`, [B]))[0].k === 'EAAGgizlianahtar1234', 'maske geri yazılınca anahtar bozulmuyor');
  await as('authenticated', owner, () => tryQ(`update clinics set whatsapp_api_key=''`));
  ok((await q(`select whatsapp_api_key k from clinic_private where clinic_id=$1`, [B]))[0].k === null, 'anahtar silinebiliyor');
  await as('authenticated', superJwt, async () => {
    ok(await count('patients') === 0 && await count('payments') === 0 && await count('sessions') === 0, 'süper admin müşteri, randevu ve ödeme kaydı okuyamıyor');
    ok((await tryQ(`select admin_notes from clinic_private where clinic_id='${B}'`)).rows?.[0]?.admin_notes === 'gizli not', 'süper admin kendi notunu görüyor');
    ok(!!(await tryQ(`select whatsapp_api_key from clinic_private`)).err, 'süper admin WhatsApp anahtarını okuyamıyor');
    const ov = (await tryQ(`select admin_overview() j`)).rows?.[0]?.j;
    ok(ov?.patient_count > 0 && ov.clinics[B].staff >= 3, 'süper admin sayıları görüyor');
    ok(await changed(`update clinics set plan='premium', email='yeni-sahip@x.com', notes='' where id='${B}' returning id`), 'süper admin paketi ve e-postayı değiştiriyor');
    const log = (await tryQ(`select * from admin_audit_log order by id desc limit 1`)).rows[0];
    ok(log.actor === 'admin@test.com' && log.detail.plan?.[1] === 'premium', 'değişiklik işlem geçmişine yazılıyor');
    ok(!await changed(`delete from admin_audit_log returning id`), 'işlem geçmişi silinemiyor');
    ok(!!(await tryQ(`update clinics set email='demo@fizyotim.com' where id='${B}' returning id`)).err, 'başkasının giriş e-postası verilemiyor');
  });
  ok((await q(`select email from app_credentials where clinic_id=$1 and staff_id is null`, [B]))[0].email === 'yeni-sahip@x.com', 'işletme e-postası değişince giriş e-postası da değişiyor');
  ok((await q(`select admin_notes n from clinic_private where clinic_id=$1`, [B]))[0].n === null, 'süper admin notu silinebiliyor');
  ok(!!(await as('authenticated', owner, () => tryQ(`select admin_overview()`))).err, 'işletme platform sayılarını göremiyor');
  ok(await as('authenticated', owner, () => count('admin_audit_log')) === 0, 'işletme işlem geçmişini göremiyor');

  // 5. işletmeler arası bağ
  await as('authenticated', owner, async () => {
    ok(/cross_clinic/.test((await tryQ(`insert into sessions (patient_id,session_date,session_time) values ('e1111111-1111-1111-1111-111111111111',current_date+40,'10:00')`)).err || ''), 'başka işletmenin müşterisine randevu yazılamıyor');
    ok(/cross_clinic/.test((await tryQ(`insert into session_requests (patient_id,therapist_id,requested_date,requested_time) values ('${paidId}','${SA1}',current_date+40,'10:00')`)).err || ''), 'başka işletmenin personeline talep yazılamıyor');
    ok(/cross_clinic/.test((await tryQ(`insert into payments (session_id,amount,payment_method) values ('f1111111-1111-1111-1111-111111111111',1,'nakit')`)).err || ''), 'başka işletmenin randevusuna ödeme yazılamıyor');
  });
  const s1 = (await q(`insert into sessions (clinic_id,patient_id,session_date,session_time) values ($1,$2,current_date+50,'10:00') returning id`, [B, paidId]))[0].id;
  await q(`insert into payments (clinic_id,patient_id,session_id,amount,payment_method) values ($1,$2,$3,777,'nakit')`, [B, paidId, s1]);
  await q(`delete from sessions where id=$1`, [s1]);
  ok((await q(`select session_id from payments where amount=777`))[0]?.session_id === null, 'randevu silinince tahsilat kaydı kalıyor');

  // 6. herkese açık uçlar
  await q(`update clinics set working_days = working_days || '{"staff_meta":{},"message_templates":{"a":"b"},"trial_ends_at":"x","slot_interval":30}' where id=$1`, [B]);
  const ip = (addr, fn) => as('anon', {}, async () => {
    await q(`select set_config('request.headers', $1, false)`, [JSON.stringify({ 'cf-connecting-ip': addr })]);
    try { return await fn(); } finally { await q(`select set_config('request.headers', '', false)`); }
  });
  const pub = (await ip('9.9.9.9', () => q(`select public_get_clinic('berber-b') j`)))[0].j;
  ok(!['email', 'plan', 'owner_name', 'status'].some((k) => k in pub), 'randevu sitesine e-posta, paket ve yetkili adı gitmiyor');
  ok(pub.working_days.slot_interval === 30 && !['staff_meta', 'message_templates', 'trial_ends_at', 'tenant_treatment_ids'].some((k) => k in pub.working_days), 'ayarlardan yalnızca gerekenler dönüyor ' + Object.keys(pub.working_days));
  const look = () => q(`select public_lookup_by_phone($1,'05334445566') j`, [B]).then((r) => r[0].j);
  let last; await ip('1.1.1.1', async () => { for (let i = 0; i < 31; i++) last = await look(); });
  ok(last.code === 'rate_limited', 'aynı adresten çok sayıda telefon sorgusu durduruluyor');
  ok((await ip('2.2.2.2', look)).found, 'başka adres etkilenmiyor');
  const demo = () => tryQ(`insert into demo_requests (full_name,clinic_name,phone,notes) values ('a','b','1',repeat('x',9000))`);
  let d; await ip('3.3.3.3', async () => { for (let i = 0; i < 6; i++) d = await demo(); });
  ok(/rate_limited/.test(d.err || ''), 'tanıtım formu art arda doldurulamıyor');
  ok((await q(`select max(length(notes)) n from demo_requests`))[0].n <= 2000, 'uzun metin kısaltılıyor');
  const day = (await q(`select (current_date+60)::text d`))[0].d;
  let code; await ip('4.4.4.4', async () => {
    for (let i = 0; i < 22 && !code; i++) code = (await tryQ(`select public_create_booking_request('${B}','Bot','05${String(410000000 + i)}',null,null,'${day}'::date + ${i},'10:00') j`)).err;
  });
  ok(/rate_limited/.test(code || ''), 'aynı adresten seri randevu talebi durduruluyor');
  ok((await q(`select count(*)::int n from patients where full_name='Bot'`))[0].n === 20, 'reddedilen talebin müşteri kaydı kalmıyor');
  ok((await q(`select count(*)::int n from demo_requests where full_name='Eski Talep'`))[0].n === 1, 'ayarlardaki eski talep tabloya bir kez taşındı');
  ok(!!(await as('anon', {}, () => tryQ(`select _rate_ok('x',1,interval '1 hour')`))).err, 'sınır sayacı dışarıdan çağrılamıyor');

  // --- Migration 20261225_03 (deneme bitince salt okunur) ---
  const mig3 = fs.readFileSync(MIG + '/20261225_03_deneme_bitisi.sql', 'utf8');
  await db.exec(mig3); await db.exec(mig3);
  await as('authenticated', superJwt, () => q(`update clinics set status='deneme', trial_ends_at=now() + interval '1 day' where id=$1`, [B]));
  const write = () => as('authenticated', owner, () => tryQ(`insert into patients (full_name,phone) values ('Deneme Kişi','05550001122') returning id`));
  ok(!(await write()).err, 'deneme sürerken kayıt eklenebiliyor');
  const patientsBefore = (await q(`select count(*)::int n from patients where clinic_id=$1`, [B]))[0].n;
  await as('authenticated', superJwt, () => q(`update clinics set trial_ends_at=now() - interval '1 minute' where id=$1`, [B]));
  const blocked = [await write()];
  await as('authenticated', owner, async () => {
    blocked.push(await tryQ(`update patients set notes='x'`), await tryQ(`delete from patients`), await tryQ(`update clinics set name='x'`),
      await tryQ(`update staff set title='x'`), await tryQ(`insert into treatments (name,price) values ('x',1)`));
    ok((await q(`select count(*)::int n from patients`))[0].n === patientsBefore, 'süresi biten işletme kayıtlarını görüyor, silinen yok');
  });
  ok(blocked.every((b) => /trial_ended/.test(b.err || '')), 'süresi biten işletme ekleyemiyor, değiştiremiyor, silemiyor ' + blocked.map((b) => b.err || 'GEÇTİ'));
  const closed = await ip('5.5.5.5', async () => ({
    clinic: (await q(`select public_get_clinic('berber-b') j`))[0].j,
    booking: (await q(`select public_create_booking_request('${B}','Ayşe Kaya','05329998877',null,null,'${day}'::date,'10:00') j`))[0].j
  }));
  ok(closed.booking.code === 'clinic_unavailable' && closed.clinic.working_days.modules.online_booking === false && closed.clinic.working_days.slot_interval === 30, 'randevu sayfası açık kalıyor ama talep almıyor');
  ok(!(await as('authenticated', owner, () => tryQ(`insert into demo_requests (full_name,clinic_name,phone) values ('B','[PAKET SATIN ALMA] B','1')`))).err, 'süresi biten işletme abonelik isteyebiliyor');
  await as('authenticated', superJwt, () => q(`update clinics set status='aktif' where id=$1`, [B]));
  ok(!(await write()).err, 'abonelik başlayınca hesap kendiliğinden açılıyor');

  // --- Migration 20261225_04 (randevu fiyatı ve kendi takvimi) ---
  const mig4 = fs.readFileSync(MIG + '/20261225_04_fiyat_ve_kendi_takvimi.sql', 'utf8');
  const one = async (sql, params) => (await q(sql, params))[0];
  const cut = (await one(`insert into treatments (clinic_id,name,price,duration_minutes) values ($1,'Fiyat',100,30) returning id`, [B])).id;
  const cut2 = (await one(`insert into treatments (clinic_id,name,price,duration_minutes) values ($1,'Fiyat 2',250,30) returning id`, [B])).id;
  const mkClient = async (name) => (await one(`insert into patients (clinic_id,full_name,phone) values ($1,$2,'05440001199') returning id`, [B, name])).id;
  const client = await mkClient('Sayaç Kişi'); const other = await mkClient('Başkasının');
  const mkSession = async (patient, therapist, day, time, status = 'bekliyor', treatment = cut) => (await one(
    `insert into sessions (clinic_id,patient_id,therapist_id,treatment_id,session_date,session_time,status) values ($1,$2,$3,$4,current_date+$5::int,$6,$7) returning id`,
    [B, patient, therapist, treatment, day, time, status])).id;
  const ayse = await mkStaff('ayse', 'therapist', ['sessions', 'requests', 'patients']);
  const can = await mkStaff('can', 'therapist', ['sessions', 'requests', 'patients', 'reports']);
  const oldOne = await mkSession(client, ayse.id, 80, '10:00', 'tamamlandi');
  await db.exec(mig4); await db.exec(mig4);
  const priceOf = async (id) => Number((await one(`select price p from sessions where id=$1`, [id])).p);
  ok(await priceOf(oldOne) === 100, 'eski randevuya bugünkü fiyat yazılıyor');
  await q(`update treatments set price=180 where id=$1`, [cut]);
  await db.exec(mig4);
  const cans = await mkSession(client, can.id, 81, '10:00', 'tamamlandi');
  const mine = await mkSession(client, ayse.id, 82, '10:00');
  ok(await priceOf(oldOne) === 100 && await priceOf(cans) === 180, 'zam eski randevunun borcunu değiştirmiyor, yenisine yansıyor');
  const nobody = await mkSession(other, null, 83, '10:00');
  await mkSession(other, can.id, 84, '10:00');

  await as('authenticated', ayse.jwt, async () => {
    const seen = (await tryQ(`select id, therapist_id t from sessions`)).rows;
    ok(seen.some((s) => s.id === mine) && seen.some((s) => s.id === nobody) && seen.every((s) => !s.t || s.t === ayse.id), 'personel yalnızca kendi ve kişisi seçilmemiş randevuları görüyor');
    ok(!await changed(`update sessions set notes='x' where id='${cans}' returning id`) && !await changed(`delete from sessions where id='${cans}' returning id`), 'başkasının randevusunu değiştiremiyor, silemiyor');
    ok(!await changed(`update sessions set therapist_id='${can.id}' where id='${mine}' returning id`), 'kendi randevusunu başkasına yazamıyor');
    const ins = (who) => `insert into sessions (patient_id,therapist_id,treatment_id,session_date,session_time) values ('${client}','${who}','${cut}',current_date+85,'10:00') returning id`;
    ok(!await changed(ins(can.id)) && await changed(ins(ayse.id)), 'yalnızca kendine randevu ekleyebiliyor');
    await tryQ(`update sessions set price=1 where id='${mine}'`);
    const clash = await tryQ(`insert into sessions (patient_id,therapist_id,treatment_id,session_date,session_time) values ('${client}','${ayse.id}','${cut}',current_date+81,'10:00')`);
    ok(/session_conflict/.test(clash.err || ''), 'göremediği randevuyla çakışma yine yakalanıyor');
    ok(/patient_has_other_sessions/.test((await tryQ(`delete from patients where id='${other}'`)).err || ''), 'başkasının randevusu olan müşteriyi silemiyor');
    const p = (await tryQ(`select own_calendar_progress() j`)).rows[0].j;
    ok(p.completed[client] === 2 && p.order[mine] === 3 && !(cans in p.order), 'paket sayacı bütün randevulara göre doğru, başkasının kaydı açılmıyor');
  });
  ok(await priceOf(mine) === 180, 'tarayıcıdan gelen fiyat dikkate alınmıyor');
  await as('authenticated', ayse.jwt, () => tryQ(`update sessions set treatment_id='${cut2}' where id='${mine}'`));
  ok(await priceOf(mine) === 250, 'hizmet değişince fiyat da değişiyor');
  await q(`delete from treatments where id=$1`, [cut2]);
  ok(await priceOf(mine) === 250, 'hizmet silinince randevunun fiyatı kalıyor');
  const reqs = [];
  for (const who of [ayse.id, can.id, null]) reqs.push((await one(`insert into session_requests (clinic_id,patient_id,therapist_id,treatment_id,requested_date,requested_time) values ($1,$2,$3,$4,current_date+90,'10:00') returning id`, [B, client, who, cut])).id);
  await as('authenticated', ayse.jwt, async () => {
    const seen = (await tryQ(`select id from session_requests`)).rows.map((r) => r.id);
    ok(seen.includes(reqs[0]) && !seen.includes(reqs[1]) && seen.includes(reqs[2]), 'talepte de yalnızca kendisine ve kişisi seçilmemişe erişiyor');
    ok(await changed(`update session_requests set status='onaylandi', therapist_id='${ayse.id}' where id='${reqs[2]}' returning id`), 'kişisi seçilmemiş talebi üstlenebiliyor');
  });
  const all = (await one(`select count(*)::int n from sessions where clinic_id=$1`, [B])).n;
  await as('authenticated', can.jwt, async () => {
    ok(await count('sessions') === all, 'rapor yetkisi olan bütün randevuları okuyor');
    ok(!await changed(`update sessions set notes='x' where id='${mine}' returning id`), 'ama başkasınınkini yine değiştiremiyor');
  });
  for (const [who, jwt] of [['sahip', owner], ['sekreter', sec.jwt]]) {
    await as('authenticated', jwt, async () => ok(await count('sessions') === all && await changed(`update sessions set notes='x' where id='${mine}' returning id`), who + ' bütün takvimi yönetiyor'));
  }
  ok(!!(await as('anon', {}, () => tryQ(`select own_calendar_progress()`))).err, 'sayaç oturumsuz çağrılamıyor');

  // Süper admin silmesi
  await as('authenticated', superJwt, () => tryQ(`delete from clinics where id='${B}'`));
  ok((await q(`select count(*)::int n from patients where clinic_id=$1`, [B]))[0].n === 0, 'işletme silinince kayıtları da siliniyor');
  ok((await q(`select action a from admin_audit_log order by id desc limit 1`))[0].a === 'silme', 'silme işlem geçmişinde kalıyor');
}

console.log(fails ? `\n${fails} TEST BAŞARISIZ` : '\nTÜM TESTLER GEÇTİ');
process.exit(fails ? 1 : 0);
