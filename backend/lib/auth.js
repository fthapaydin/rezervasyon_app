// Kimlik doğrulama: bcrypt şifreler (app_credentials) + Supabase uyumlu JWT.
// Token, Supabase projesinin JWT secret'ı ile imzalanır; böylece frontend
// aynı token'ı supabase-js'e verip RLS'i (clinic_id / app_role claim'leri) kullanır.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');

const JWT_SECRET = (process.env.SUPABASE_JWT_SECRET || '').trim();
const TOKEN_TTL_SECONDS = 12 * 60 * 60;
const SUPERADMIN_TTL_SECONDS = 4 * 60 * 60; // platform yönetimi: daha kısa oturum
const SUPERADMIN_SUB = '00000000-0000-0000-0000-000000000001';
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const MIN_PASSWORD_LENGTH = 8;
const DUMMY_HASH = bcrypt.hashSync('kullanici-yok-zamanlama-esitleme', 10);

const ALL_TABS = ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings'];
const ROLE_DEFAULT_TABS = {
  admin: ALL_TABS,
  secretary: ['sessions', 'requests', 'patients'],
  therapist: ['sessions', 'patients', 'requests']
};
// Ekip ve ayarlar yalnızca sahip / yönetici rolünde açılır (veritabanı da böyle: is_clinic_manager)
const MANAGER_ONLY_TABS = ['staff', 'settings'];

function isAuthConfigured() {
  return JWT_SECRET.length >= 32;
}

function signToken(claims, ttl = TOKEN_TTL_SECONDS) {
  const token = jwt.sign(
    { aud: 'authenticated', role: 'authenticated', ...claims },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: ttl }
  );
  return { token, expires_at: Date.now() + ttl * 1000 };
}

function signClinicToken({ clinicId, staffId, appRole, email }) {
  return signToken({
    sub: staffId || clinicId,
    clinic_id: clinicId,
    staff_id: staffId || null,
    app_role: appRole,
    email
  });
}

function signSuperAdminToken(email) {
  return signToken({ sub: SUPERADMIN_SUB, app_role: 'superadmin', email }, SUPERADMIN_TTL_SECONDS);
}

function verifyToken(raw) {
  if (!isAuthConfigured() || !raw) return null;
  try {
    return jwt.verify(raw, JWT_SECRET, { algorithms: ['HS256'], audience: 'authenticated' });
  } catch {
    return null;
  }
}

function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

function validatePassword(pw) {
  const s = String(pw || '');
  if (s.length < MIN_PASSWORD_LENGTH) return `Şifre en az ${MIN_PASSWORD_LENGTH} karakter olmalıdır.`;
  if (s.length > 128) return 'Şifre çok uzun.';
  return null;
}

const hashPassword = (pw) => bcrypt.hash(String(pw), 10);

// Veritabanındaki _trial_ended() ile aynı: süresi biten deneme salt okunurdur
const trialEnded = (clinic) => clinic?.status === 'deneme' && Boolean(clinic.trial_ends_at) && new Date(clinic.trial_ends_at).getTime() < Date.now();

// Veritabanındaki _live_session() ile aynı: kolon, boşsa rol varsayılanı
function allowedTabsFor(staff) {
  if (!staff || staff.role === 'admin') return ALL_TABS;
  const tabs = Array.isArray(staff.allowed_tabs) && staff.allowed_tabs.length
    ? staff.allowed_tabs
    : ROLE_DEFAULT_TABS[staff.role] || ROLE_DEFAULT_TABS.therapist;
  return tabs.filter((t) => !MANAGER_ONLY_TABS.includes(t));
}

const maskKey = (key) => (!key || key.startsWith('••••') ? key : `••••${key.slice(-4)}`);

// Tarayıcıya giden klinik nesnesi: şifre, süper admin notu ve WhatsApp anahtarı çıkarılır
function safeClinic(clinic) {
  if (!clinic) return clinic;
  const { password, notes, whatsapp_api_key, ...rest } = clinic;
  const strip = (j) => {
    if (!j || typeof j !== 'object' || Array.isArray(j) || !j.staff_meta) return j;
    const staff_meta = {};
    for (const [id, m] of Object.entries(j.staff_meta)) {
      const { password: _p, ...m2 } = m || {};
      staff_meta[id] = m2;
    }
    return { ...j, staff_meta };
  };
  return {
    ...rest,
    whatsapp_api_key: maskKey(whatsapp_api_key),
    working_days: strip(rest.working_days),
    working_schedule: strip(rest.working_schedule)
  };
}

/**
 * E-posta + şifre doğrular. Başarılıysa { clinic, staff, credential } döner.
 * Hatalı denemeleri sayar, 5 hatada hesabı 15 dk kilitler.
 */
async function authenticate(admin, email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) return { error: 'E-posta ve şifre zorunludur.', status: 400 };

  const { data: cred, error } = await admin
    .from('app_credentials')
    .select('*')
    .eq('email', cleanEmail)
    .maybeSingle();
  if (error) throw error;

  // Kullanıcı yoksa da bcrypt çalıştır: yanıt süresinden e-posta varlığı anlaşılmasın
  const hash = cred?.password_hash || DUMMY_HASH;
  const locked = cred?.locked_until && new Date(cred.locked_until) > new Date();
  const match = await bcrypt.compare(String(password), hash);

  if (!cred) return { error: 'E-posta veya şifre hatalı.', status: 401 };
  if (locked) return { error: 'Çok fazla hatalı deneme. Lütfen 15 dakika sonra tekrar deneyin.', status: 429 };

  if (!match) {
    const attempts = (cred.failed_attempts || 0) + 1;
    await admin.from('app_credentials').update({
      failed_attempts: attempts >= MAX_FAILED_ATTEMPTS ? 0 : attempts,
      locked_until: attempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null
    }).eq('id', cred.id);
    return { error: 'E-posta veya şifre hatalı.', status: 401 };
  }

  if (cred.failed_attempts || cred.locked_until) {
    await admin.from('app_credentials').update({ failed_attempts: 0, locked_until: null }).eq('id', cred.id);
  }

  const { data: clinic } = await admin.from('clinics').select('*').eq('id', cred.clinic_id).maybeSingle();
  if (!clinic) return { error: 'E-posta veya şifre hatalı.', status: 401 };
  if (clinic.status === 'pasif') {
    return { error: 'Hesabınız pasife alınmıştır. Lütfen yöneticiyle iletişime geçiniz.', status: 403 };
  }

  let staff = null;
  if (cred.staff_id) {
    const { data } = await admin.from('staff').select('*').eq('id', cred.staff_id).maybeSingle();
    staff = data;
    if (!staff || staff.clinic_id !== clinic.id) return { error: 'E-posta veya şifre hatalı.', status: 401 };
    if (staff.is_active === false) {
      return { error: 'Personel hesabınız pasife alınmıştır. Lütfen işletme yöneticinizle görüşün.', status: 403 };
    }
  }
  await admin.from('app_credentials').update({ last_login_at: new Date().toISOString() }).eq('id', cred.id);
  return { clinic, staff, credential: cred };
}

/**
 * Token'ın bugün hâlâ geçerli olduğunu doğrular: işletme açık mı, personel duruyor mu, şifre değişmiş mi?
 * Aynı kural veritabanında _live_session() içindedir; burası RLS'i atlayan (service role) uçlar için.
 * Geçerliyse { clinic, staff, credential }, değilse null.
 */
async function loadLiveSession(admin, claims) {
  const staffId = claims.staff_id || null;
  if (!staffId && claims.app_role !== 'owner') return null;
  let credQ = admin.from('app_credentials').select('*').eq('clinic_id', claims.clinic_id);
  credQ = staffId ? credQ.eq('staff_id', staffId) : credQ.is('staff_id', null);
  const [clinicRes, credRes, staffRes] = await Promise.all([
    admin.from('clinics').select('*').eq('id', claims.clinic_id).maybeSingle(),
    credQ.maybeSingle(),
    staffId ? admin.from('staff').select('*').eq('id', staffId).maybeSingle() : { data: null }
  ]);
  const failed = clinicRes.error || credRes.error || staffRes.error;
  if (failed) throw failed;
  const clinic = clinicRes.data;
  const credential = credRes.data;
  const staff = staffRes.data;
  if (!clinic || clinic.status === 'pasif' || !credential) return null;
  if (staffId && (!staff || staff.clinic_id !== clinic.id || staff.is_active === false)) return null;
  const changedAt = credential.password_changed_at ? new Date(credential.password_changed_at).getTime() : 0;
  if ((claims.iat || 0) * 1000 < changedAt - 10000) return null; // 10 sn saat farkı payı
  return { clinic, staff, credential };
}

// Giriş yanıtı: token + panelin beklediği clinic / activeUser nesneleri
function buildSession({ clinic, staff }) {
  const appRole = staff ? (staff.role || 'therapist') : 'owner';
  const email = staff ? staff.email : clinic.email;
  const { token, expires_at } = signClinicToken({ clinicId: clinic.id, staffId: staff?.id, appRole, email });
  const user = staff
    ? {
        is_owner: false,
        staff_id: staff.id,
        full_name: staff.full_name,
        role: staff.role || 'therapist',
        title: staff.title,
        color: staff.color,
        email: staff.email,
        clinic_id: clinic.id,
        allowed_tabs: allowedTabsFor(staff)
      }
    : {
        is_owner: true,
        role: 'admin',
        full_name: clinic.owner_name || clinic.name,
        email: clinic.email,
        clinic_id: clinic.id,
        allowed_tabs: ALL_TABS
      };
  return { token, expires_at, clinic: safeClinic(clinic), user };
}

/**
 * Kiracı route'ları için: token zorunlu. req.auth = claim'ler,
 * req.db = kullanıcının token'ıyla açılmış Supabase istemcisi (RLS uygulanır).
 */
function makeRequireAuth({ supabaseUrl, anonKey }) {
  return function requireAuth(req, res, next) {
    if (!isAuthConfigured()) {
      return res.status(503).json({ error: 'Sunucuda SUPABASE_JWT_SECRET yapılandırılmamış.' });
    }
    const raw = bearer(req);
    const claims = verifyToken(raw);
    if (!claims || !claims.clinic_id) {
      return res.status(401).json({ error: 'Oturumunuz sona erdi. Lütfen tekrar giriş yapın.' });
    }
    req.auth = claims;
    req.db = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${raw}` } }
    });
    next();
  };
}

/** RLS'i atlayan uçlardan önce: rol token'dan değil, veritabanındaki güncel kayıttan okunur. */
const makeRequireLiveSession = (admin) => async function requireLiveSession(req, res, next) {
  try {
    const live = await loadLiveSession(admin, req.auth);
    if (!live) return res.status(401).json({ error: 'Oturumunuz sona erdi. Lütfen tekrar giriş yapın.' });
    req.live = live;
    req.auth.app_role = live.staff ? (live.staff.role || 'therapist') : 'owner';
    next();
  } catch (err) {
    console.error('Oturum denetimi:', err.message);
    res.status(503).json({ error: 'Oturum doğrulanamadı. Lütfen tekrar deneyin.' });
  }
};

function requireManager(req, res, next) {
  if (!['owner', 'admin'].includes(req.auth?.app_role)) {
    return res.status(403).json({ error: 'Bu işlem için işletme yöneticisi yetkisi gerekir.' });
  }
  next();
}

/** Google Authenticator uyumlu 6 haneli kod (RFC 6238, 30 sn, ±1 adım). */
function verifyTotp(secretBase32, code, now = Date.now()) {
  const digits = String(code || '').replace(/\D/g, '');
  if (digits.length !== 6) return false;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of String(secretBase32).toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
  const step = Math.floor(now / 30000);
  return [step - 1, step, step + 1].some((n) => {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(n));
    const mac = crypto.createHmac('sha1', key).update(counter).digest();
    const offset = mac[19] & 15;
    const value = String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
    return crypto.timingSafeEqual(Buffer.from(value), Buffer.from(digits));
  });
}

/** İşletme sahibi veya personel için giriş bilgisini oluşturur / günceller. */
async function upsertCredential(admin, { clinicId, staffId = null, email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw Object.assign(new Error('Giriş için e-posta adresi gerekli.'), { status: 400 });
  const pwErr = validatePassword(password);
  if (pwErr) throw Object.assign(new Error(pwErr), { status: 400 });

  // Aynı e-posta başka bir hesapta kullanılıyor mu?
  const { data: clash } = await admin.from('app_credentials').select('id, clinic_id, staff_id').eq('email', cleanEmail).maybeSingle();
  let existingQ = admin.from('app_credentials').select('id').eq('clinic_id', clinicId);
  existingQ = staffId ? existingQ.eq('staff_id', staffId) : existingQ.is('staff_id', null);
  const { data: existing } = await existingQ.maybeSingle();

  if (clash && clash.id !== existing?.id) {
    throw Object.assign(new Error('Bu e-posta adresi başka bir hesapta kullanılıyor.'), { status: 409 });
  }

  const row = {
    clinic_id: clinicId,
    staff_id: staffId,
    email: cleanEmail,
    password_hash: await hashPassword(password),
    failed_attempts: 0,
    locked_until: null,
    updated_at: new Date().toISOString()
  };
  const { error } = existing
    ? await admin.from('app_credentials').update(row).eq('id', existing.id)
    : await admin.from('app_credentials').insert([row]);
  if (error) throw error;
}

module.exports = {
  trialEnded, ALL_TABS,
  MIN_PASSWORD_LENGTH,
  isAuthConfigured,
  signSuperAdminToken,
  verifyToken,
  bearer,
  validatePassword,
  authenticate,
  buildSession,
  safeClinic,
  makeRequireAuth,
  makeRequireLiveSession,
  verifyTotp,
  requireManager,
  upsertCredential
};
