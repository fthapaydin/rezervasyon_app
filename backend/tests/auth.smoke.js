// Çalıştırma: cd backend && npm run test:auth  (sahte bir Supabase REST sunucusu kurar, gerçek veritabanına dokunmaz)
// Backend duman testi: sahte Supabase (PostgREST) yanıtlarıyla auth akışı
process.env.SUPABASE_URL = 'http://127.0.0.1:59999';
process.env.SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
process.env.SUPABASE_JWT_SECRET = 'x'.repeat(40);
process.env.SUPERADMIN_PASSWORD = 'cok-guclu-sifre-123';
process.env.SUPERADMIN_EMAIL = 'admin@test.com';
process.env.PORT = '59998';
process.env.NODE_ENV = 'development';
process.env.SUPERADMIN_TOTP_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // RFC 6238 örnek anahtarı
const http = require('http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const hash = bcrypt.hashSync('dogru-sifre-1', 10);
const C = 'b2222222-2222-2222-2222-222222222222';
const cred = { id: 'k1', clinic_id: C, staff_id: null, email: 'b@x.com', password_hash: hash, failed_attempts: 0, locked_until: null };
const seen = [];
const staffRow = { id: 's1', clinic_id: C, full_name: 'Personel', email: 'p@x.com', role: 'secretary', is_active: true, allowed_tabs: ['sessions', 'settings'] };
const staffCred = { id: 'k2', clinic_id: C, staff_id: 's1', email: 'p@x.com', password_hash: hash };
let failStaffInsert = false;
let trial = {};
// Sahte PostgREST
http.createServer((req, res) => {
  let body = ''; req.on('data', d => body += d); req.on('end', () => {
    seen.push({ m: req.method, u: req.url, auth: req.headers.authorization });
    res.setHeader('content-type', 'application/json');
    const u = req.url;
    if (u.startsWith('/rest/v1/app_credentials') && req.method === 'GET' && u.includes('clinic_id=eq.')) {
      const row = u.includes('staff_id=eq.s1') ? staffCred : u.includes(`clinic_id=eq.${C}`) ? cred : null;
      return res.end(JSON.stringify(row));
    }
    if (u.startsWith('/rest/v1/app_credentials') && req.method === 'GET') return res.end(JSON.stringify(u.includes('b%40x.com') || u.includes('b@x.com') ? cred : null));
    if (u.startsWith('/rest/v1/app_credentials')) { if (req.method === 'PATCH') Object.assign(cred, JSON.parse(body)); return res.end('[]'); }
    if (u.startsWith('/rest/v1/staff')) {
      if (req.method === 'POST' && failStaffInsert) { res.statusCode = 400; return res.end(JSON.stringify({ code: '22001', message: 'value too long for type character varying' })); }
      return res.end(JSON.stringify(req.method === 'POST' ? [staffRow] : staffRow));
    }
    if (u.startsWith('/rest/v1/clinics') && req.method === 'POST') return res.end(JSON.stringify({ ...JSON.parse(body)[0], id: 'yeni', notes: 'gizli not' }));
    if (u.startsWith('/rest/v1/clinics') && req.method === 'PATCH') { res.statusCode = 409; return res.end(JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint "clinics_slug_key"' })); }
    if (u.startsWith('/rest/v1/clinics')) return res.end(JSON.stringify({ id: C, name: 'B', email: 'b@x.com', password: '[tasindi]', status: 'aktif', trial_ends_at: null, ...trial, notes: 'süper admin notu', whatsapp_api_key: 'EAAGacikanahtar9876', working_days: { staff_meta: { s1: { password: 'gizli', allowed_tabs: ['x'] } } } }));
    if (u.startsWith('/rest/v1/patients')) return res.end('[]');
    // Veritabanındaki çakışma tetikleyicisi her eklemeyi reddediyormuş gibi
    if (u.startsWith('/rest/v1/sessions') && req.method === 'POST') { res.statusCode = 409; return res.end(JSON.stringify({ code: '23P01', message: 'session_conflict', details: 'staff', hint: null })); }
    if (u.startsWith('/rest/v1/session_requests')) return res.end(JSON.stringify({ id: 'q1', clinic_id: C, status: 'bekliyor', patient_id: 'p', treatment_id: 't', therapist_id: 's', requested_date: '2026-12-30', requested_time: '14:30' }));
    res.end('null');
  });
}).listen(59999, async () => {
  require('../server.js');
  await new Promise(r => setTimeout(r, 800));
  const call = (method, path, body, token) => fetch('http://127.0.0.1:59998' + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined
  }).then(async r => ({ status: r.status, body: await r.json().catch(() => null), headers: r.headers }));
  let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };

  let r = await call('GET', '/api/patients');
  ok(r.status === 401, 'token olmadan /api/patients → 401');
  r = await call('GET', '/api/patients', null, 'sahte.token.x');
  ok(r.status === 401, 'geçersiz token → 401');
  r = await call('POST', '/api/auth/login', { email: 'b@x.com', password: 'yanlis' });
  ok(r.status === 401, 'yanlış şifre → 401');
  ok(cred.failed_attempts === 1, 'hatalı deneme sayıldı');
  r = await call('POST', '/api/auth/login', { email: 'yok@x.com', password: 'yanlis' });
  ok(r.status === 401, 'olmayan kullanıcı → 401 (aynı mesaj): ' + r.body?.error);
  r = await call('POST', '/api/auth/login', { email: 'B@x.com ', password: 'dogru-sifre-1' });
  ok(r.status === 200 && r.body.token, 'doğru şifre → token');
  const claims = jwt.verify(r.body.token, process.env.SUPABASE_JWT_SECRET);
  ok(claims.role === 'authenticated' && claims.aud === 'authenticated' && claims.clinic_id === C && claims.app_role === 'owner', 'token claim’leri Supabase/RLS uyumlu');
  ok(!('password' in r.body.clinic) && !JSON.stringify(r.body.clinic).includes('gizli'), 'yanıtta şifre / staff_meta şifresi yok');
  ok(r.body.user.is_owner && r.body.user.allowed_tabs.length === 9, 'activeUser sahip olarak dönüyor');
  ok(cred.failed_attempts === 0, 'başarılı girişte sayaç sıfırlandı');
  const token = r.body.token;
  seen.length = 0;
  r = await call('GET', '/api/patients', null, token);
  ok(r.status === 200, 'token ile /api/patients → 200');
  const pr = seen.find(x => x.u.startsWith('/rest/v1/patients'));
  ok(pr && pr.auth === 'Bearer ' + token, 'backend kiracı sorgusunu kullanıcının token’ıyla yaptı (RLS devrede)');
  r = await call('PUT', '/api/clinics/baska-klinik', { name: 'x' }, token);
  ok(r.status === 403, 'başka kliniği güncelleme → 403');
  r = await call('POST', '/api/sessions', { patient_id: 'p', treatment_id: 't', therapist_id: 's', session_date: '2026-12-30', session_time: '14:30' }, token);
  ok(r.status === 409 && /çakışıyor/.test(r.body.error), 'çakışan randevu → 409: ' + r.body?.error);
  seen.length = 0;
  r = await call('PUT', '/api/session-requests/q1', { status: 'onaylandi' }, token);
  ok(r.status === 409 && !seen.some(x => x.m === 'PATCH'), 'saat doluyken onaylanan talep beklemede kalıyor');
  r = await call('GET', '/api/auth/me', null, token);
  ok(r.status === 200 && !JSON.stringify(r.body).includes('süper admin notu') && !JSON.stringify(r.body).includes('acikanahtar'), 'oturum yanıtında süper admin notu ve WhatsApp anahtarı yok');
  const sign = (claims) => jwt.sign({ aud: 'authenticated', role: 'authenticated', clinic_id: C, ...claims }, process.env.SUPABASE_JWT_SECRET);
  const staffToken = sign({ staff_id: 's1', app_role: 'admin' });
  r = await call('GET', '/api/auth/me', null, staffToken);
  ok(r.status === 200 && !r.body.user.allowed_tabs.includes('settings') && r.body.user.allowed_tabs.includes('sessions'), 'personele ayarlar bölümü verilmiyor');
  r = await call('PUT', '/api/staff/s1/password', { password: 'yeni-sifre-1' }, staffToken);
  ok(r.status === 403, 'yetkisi düşürülen personel eski yönetici token’ıyla şifre değiştiremiyor');
  staffRow.is_active = false;
  r = await call('GET', '/api/auth/me', null, staffToken);
  ok(r.status === 401, 'kapatılan personelin oturumu yenilenmiyor');
  r = await call('PUT', '/api/auth/password', { current_password: 'dogru-sifre-1', new_password: 'yeni-sifre-1' }, token);
  ok(r.status === 200 && jwt.verify(r.body.token, process.env.SUPABASE_JWT_SECRET).clinic_id === C, 'şifre değişince yeni oturum dönüyor');
  trial = { status: 'deneme', trial_ends_at: new Date(Date.now() - 1000).toISOString() };
  r = await call('POST', '/api/whatsapp/send-template', { to_phone: '05551112233', type: 'reminder' }, token);
  ok(r.status === 403 && /Deneme süreniz bitti/.test(r.body.error), 'süresi biten denemede WhatsApp gönderilmiyor');
  r = await call('GET', '/api/auth/me', null, token);
  ok(r.status === 200, 'süresi biten denemede giriş açık kalıyor');
  trial = {};
  cred.password_changed_at = new Date(Date.now() + 60000).toISOString();
  r = await call('GET', '/api/auth/me', null, token);
  ok(r.status === 401, 'şifre değişiminden önceki oturum yenilenmiyor');
  cred.password_changed_at = null;
  r = await call('PUT', '/api/clinics/' + C, { name: 'x' }, token);
  ok(r.status === 409 && !/duplicate|constraint/.test(r.body.error), 'veritabanı hatası Türkçe ve ayrıntısız: ' + r.body?.error);
  const ther = jwt.sign({ aud: 'authenticated', role: 'authenticated', clinic_id: C, app_role: 'therapist' }, process.env.SUPABASE_JWT_SECRET);
  r = await call('POST', '/api/staff', { full_name: 'x' }, ther);
  ok(r.status === 403, 'terapist personel ekleyemez → 403');
  r = await call('GET', '/api/superadmin/clinics', null, token);
  ok(r.status === 403, 'işletme token’ı süper admin route’una giremez');
  r = await call('POST', '/api/superadmin/login', { email: 'admin@test.com', password: 'yanlis' });
  ok(r.status === 401, 'süper admin yanlış şifre → 401');
  r = await call('POST', '/api/superadmin/login', { email: 'admin@test.com', password: 'cok-guclu-sifre-123' });
  ok(r.status === 401 && r.body.code === 'totp_required', 'süper admin şifreden sonra doğrulama kodu istiyor');
  const { verifyTotp } = require('../lib/auth');
  ok(verifyTotp(process.env.SUPERADMIN_TOTP_SECRET, '287082', 59000) && !verifyTotp(process.env.SUPERADMIN_TOTP_SECRET, '287083', 59000), 'doğrulama kodu RFC 6238 ile uyumlu');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = require('crypto').createHmac('sha1', '12345678901234567890').update(counter).digest();
  const code = String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
  r = await call('POST', '/api/superadmin/login', { email: 'admin@test.com', password: 'cok-guclu-sifre-123', code });
  ok(r.status === 200 && jwt.verify(r.body.token, process.env.SUPABASE_JWT_SECRET).app_role === 'superadmin', 'süper admin girişi JWT veriyor');
  r = await call('GET', '/api/superadmin/me', null, r.body.token);
  ok(r.status === 200, 'süper admin token’ı ile /me');
  r = await call('POST', '/api/auth/register-clinic', { clinic_name: 'a', owner_name: 'b', email: 'c@d.com', password: '123' });
  ok(r.status === 400, 'kısa şifreyle kayıt → 400: ' + r.body?.error);
  const signup = { clinic_name: 'Işık Halı Saha', owner_name: 'Deniz', phone: '05551112233', password: 'uzun-sifre-1', sector_type: 'hali_saha' };
  r = await call('POST', '/api/auth/register-clinic', { ...signup, email: 'gecersiz' });
  ok(r.status === 400, 'geçersiz e-postayla kayıt → 400');
  seen.length = 0;
  r = await call('POST', '/api/auth/register-clinic', { ...signup, email: 'yeni@x.com' });
  ok(r.status === 201 && r.body.token && /^isik-hali-saha-\d{4}$/.test(r.body.clinic.slug) && r.body.clinic.work_end_time === '24:00', 'kayıt: hesap açılıyor ' + r.body?.clinic?.slug);
  ok(['app_credentials', 'staff', 'treatments', 'demo_requests'].every((t) => seen.some((x) => x.m === 'POST' && x.u.startsWith('/rest/v1/' + t))), 'giriş, personel, hizmet ve talep kaydı yazılıyor');
  failStaffInsert = true; seen.length = 0;
  r = await call('POST', '/api/auth/register-clinic', { ...signup, email: 'yeni2@x.com' });
  ok(r.status === 400 && seen.some((x) => x.m === 'DELETE' && x.u.includes('id=eq.yeni')), 'yarıda kalan kayıt geri alınıyor');
  ok(!!r.headers.get('x-content-type-options'), 'helmet başlıkları var');
  // Rate limit: 20 giriş/15dk
  let last; for (let i = 0; i < 25; i++) last = await call('POST', '/api/auth/login', { email: 'z@z.com', password: 'x' });
  ok(last.status === 429, 'giriş rate limit → 429');
  console.log(fails ? `${fails} BAŞARISIZ` : 'TÜMÜ GEÇTİ');
  process.exit(fails ? 1 : 0);
});
