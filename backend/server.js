const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const cors = require('cors');
const crypto = require('crypto');
require('dotenv').config();
const auth = require('./lib/auth');
const { createClient } = require('@supabase/supabase-js');
const axios = require('axios');

const app = express();
app.set('trust proxy', 1); // Render / reverse proxy arkasında gerçek IP (rate limit için)
app.use(helmet());
const port = process.env.PORT || 5001;

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'https://fizyotim.com',
  'https://www.fizyotim.com',
  process.env.FRONTEND_URL
].filter(Boolean);

// Ek izinli origin'ler: CORS_ORIGINS=https://a.com,https://b.com
(process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean).forEach(o => allowedOrigins.push(o));

function isAllowedOrigin(origin) {
  if (allowedOrigins.includes(origin)) return true;
  let u;
  try { u = new URL(origin); } catch { return false; }
  // Geliştirmede herhangi bir localhost portu
  if (process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(u.hostname)) return true;
  // İzinli alan adlarının alt alan adları (randevu.fizyotim.com gibi); "evilfizyotim.com" eşleşmez
  return u.protocol === 'https:' && allowedOrigins.some(o => {
    try { return u.hostname.endsWith('.' + new URL(o).hostname.replace(/^www\./, '')); } catch { return false; }
  });
}

app.use(cors({
  origin: function (origin, callback) {
    // origin yok = sunucudan sunucuya / curl istekleri (tarayıcı değil)
    if (!origin || isAllowedOrigin(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true
}));

app.use(express.json({ limit: '1mb' }));

const supabaseUrl = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPERADMIN_SECRET = (process.env.SUPERADMIN_SECRET_KEY || '').trim();
const SUPERADMIN_EMAIL = (process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
const SUPERADMIN_PASSWORD = (process.env.SUPERADMIN_PASSWORD || '').trim();
const SUPERADMIN_TOTP_SECRET = (process.env.SUPERADMIN_TOTP_SECRET || '').trim(); // doluysa girişte 6 haneli kod da istenir
const BOOKING_URL = (process.env.BOOKING_URL || 'https://randevu.fizyotim.com').replace(/\/$/, '');

if (!supabaseUrl || !anonKey || !serviceKey) {
  console.warn("UYARI: SUPABASE_URL, SUPABASE_ANON_KEY ve SUPABASE_SERVICE_ROLE_KEY tanımlanmalıdır!");
}
if (!auth.isAuthConfigured()) {
  console.warn("UYARI: SUPABASE_JWT_SECRET (Supabase → Project Settings → API → JWT Secret) tanımlanmalıdır; giriş çalışmaz!");
}

// Service role istemcisi: RLS'i atlar. YALNIZCA giriş/kayıt, süper admin ve
// herkese açık RPC'ler için kullanılır. Kiracı route'ları req.db kullanır.
const supabase = supabaseUrl && serviceKey
  ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

const requireAuth = auth.makeRequireAuth({ supabaseUrl, anonKey });
const requireLiveSession = auth.makeRequireLiveSession(supabase);
const { requireManager } = auth;

// Giriş denemeleri: IP başına 15 dakikada 20 HATALI istek; aynı ağdaki personelin başarılı girişleri sayılmaz (hesap bazlı kilit ayrıca auth.js'te)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Çok fazla deneme yapıldı. Lütfen 15 dakika sonra tekrar deneyin.' }
});
// Kayıt / herkese açık yazma işlemleri
const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Çok fazla istek. Lütfen daha sonra tekrar deneyin.' }
});
// Genel API sınırı
app.use('/api/', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));

function safeCompare(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (!strA || !strB) return false;
  const hashA = crypto.createHash('sha256').update(strA).digest();
  const hashB = crypto.createHash('sha256').update(strB).digest();
  return crypto.timingSafeEqual(hashA, hashB) && strA.length === strB.length;
}

// Kiracı kimliği yalnızca doğrulanmış token'dan gelir (x-clinic-id başlığı artık dikkate alınmaz)
const getClinicId = (req) => req.auth?.clinic_id || null;

const TRIAL_ENDED = 'Deneme süreniz bitti; kayıtlarınız duruyor ama değişiklik yapılamıyor. Devam etmek için aboneliğinizi başlatın.';
// Veritabanı hataları kullanıcıya ham haliyle gösterilmez; ayrıntı yalnızca sunucu kaydına yazılır
const sendError = (res, err) => {
  const text = `${err.message || ''} ${err.details || ''}`;
  const reply = (status, error) => res.status(status).json({ error });
  // sessions_no_overlap (20261225_01_cakisma.sql) üst üste binen randevuyu reddetti
  if (err.code === '23P01') return reply(409, 'Bu saat dolu: başka bir randevuyla çakışıyor.');
  if (err.code === '23505') {
    if (/slug/.test(text)) return reply(409, 'Bu randevu adresi başka bir işletmede kullanılıyor.');
    if (/email/.test(text)) return reply(409, 'Bu e-posta adresi başka bir hesapta kullanılıyor.');
    return reply(409, 'Bu kayıt zaten var.');
  }
  if (/trial_ended/.test(text)) return reply(403, TRIAL_ENDED);
  if (err.code === '42501') {
    return reply(403, /patient_has_payments/.test(text)
      ? 'Bu kişinin tahsilat kaydı var; yalnızca ödeme yetkisi olan biri silebilir.'
      : 'Bu işlem için yetkiniz yok.');
  }
  if (err.code === '23503') return reply(400, 'Seçilen kayıt bu işletmede bulunamadı.');
  if (err.code === 'PGRST116') return reply(404, 'Kayıt bulunamadı.');
  if (['22P02', '22007', '22008', '23502', '23514', '22001'].includes(err.code)) return reply(400, 'Gönderilen bilgilerde hata var. Alanları kontrol edin.');
  if (err.status && err.status < 500) return reply(err.status, err.message);
  console.error('Sunucu hatası:', err.code || '', err.message);
  return reply(500, 'İşlem tamamlanamadı. Lütfen tekrar deneyin.');
};

// Güncelleme hiçbir satıra dokunmadıysa (kayıt yok ya da yetki yok) başarı gibi dönmesin
const sendRow = (res, rows) => (rows?.length ? res.json(rows[0]) : res.status(404).json({ error: 'Kayıt bulunamadı ya da yetkiniz yok.' }));

// Superadmin yetkilendirme: Supabase JWT (app_role=superadmin) veya sunucu anahtarı
const verifySuperAdmin = async (req, res, next) => {
  const claims = auth.verifyToken(auth.bearer(req));
  if (claims && claims.app_role === 'superadmin') {
    req.superadmin = claims;
    // İşletme kayıtları yöneticinin kendi token'ıyla değiştirilir; işlem geçmişine e-postası yazılır
    req.db = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${auth.bearer(req)}` } }
    });
    return next();
  }
  const superKey = req.headers['x-superadmin-key'];
  if (superKey && SUPERADMIN_SECRET.length >= 16 && safeCompare(String(superKey).trim(), SUPERADMIN_SECRET)) {
    req.superadmin = { email: 'sunucu anahtarı' };
    req.db = supabase;
    return next();
  }
  return res.status(claims ? 403 : 401).json({ error: 'Yönetici oturumunuz sona erdi. Lütfen tekrar giriş yapın.' });
};

// --- AUTH & CLINICS ---

// Tek giriş noktası: işletme sahibi ve personel (şifreler app_credentials'ta bcrypt)
async function handleLogin(req, res) {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  if (!auth.isAuthConfigured()) return res.status(503).json({ error: "Sunucuda SUPABASE_JWT_SECRET yapılandırılmamış." });
  try {
    const result = await auth.authenticate(supabase, req.body?.email, req.body?.password);
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json(auth.buildSession(result));
  } catch (err) {
    console.error('Giriş hatası:', err.message);
    res.status(500).json({ error: 'Giriş sırasında bir hata oluştu.' });
  }
}
app.post('/api/auth/login', loginLimiter, handleLogin);
app.post('/api/auth/clinic-login', loginLimiter, handleLogin); // eski istemciler için

// Oturum yenileme: geçerli token ile güncel klinik/kullanıcı bilgisi ve yeni token
app.get('/api/auth/me', requireAuth, requireLiveSession, (req, res) => {
  res.json(auth.buildSession(req.live));
});

// Kendi şifresini değiştirme (sahip veya personel). Diğer cihazlardaki oturumlar düşer,
// bu cihaz yanıttaki yeni token ile devam eder.
app.put('/api/auth/password', loginLimiter, requireAuth, requireLiveSession, async (req, res) => {
  const { current_password, new_password } = req.body || {};
  const { clinic, staff, credential } = req.live;
  try {
    const pwErr = auth.validatePassword(new_password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    const check = await auth.authenticate(supabase, credential.email, current_password);
    if (check.error) return res.status(check.status === 401 ? 400 : check.status).json({ error: check.status === 401 ? 'Mevcut şifre hatalı.' : check.error });
    await auth.upsertCredential(supabase, { clinicId: clinic.id, staffId: staff?.id || null, email: credential.email, password: new_password });
    res.json({ success: true, ...auth.buildSession({ clinic, staff }) });
  } catch (err) {
    sendError(res, err);
  }
});

// Personel giriş şifresi belirleme (yalnızca sahip / yönetici)
app.put('/api/staff/:id/password', requireAuth, requireLiveSession, requireManager, async (req, res) => {
  const { password } = req.body || {};
  try {
    const { data: staff } = await supabase.from('staff').select('id, clinic_id, email').eq('id', req.params.id).maybeSingle();
    if (!staff || staff.clinic_id !== req.auth.clinic_id) return res.status(404).json({ error: 'Personel bulunamadı.' });
    if (!staff.email) return res.status(400).json({ error: 'Personelin giriş yapabilmesi için önce e-posta adresi girilmelidir.' });
    await auth.upsertCredential(supabase, { clinicId: staff.clinic_id, staffId: staff.id, email: staff.email, password });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err);
  }
});

// Kendi kendine hesap açma: 14 gün deneme, iş türüne göre hazır hizmetler
app.post('/api/auth/register-clinic', signupLimiter, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  if (!auth.isAuthConfigured()) return res.status(503).json({ error: "Sunucuda SUPABASE_JWT_SECRET yapılandırılmamış." });
  const { clinic_name, owner_name, phone, email, password, city, sector_type } = req.body || {};
  try {
    const clinic = await createClinicAccount(supabase, {
      name: clinic_name, owner_name, phone, email, password, city, sector_type, status: 'deneme', plan: 'standart'
    });
    // Yönetim panelindeki listede de görünsün; bu kayıt hesabın açılmasını engellemez
    const { error: logErr } = await supabase.from('demo_requests').insert([{
      full_name: clinic.owner_name,
      clinic_name: clinic.name,
      phone: clinic.phone,
      email: clinic.email,
      city: clinic.city,
      plan: '14-gun-deneme',
      status: 'demo_acildi',
      notes: 'Siteden kendisi hesap açtı.'
    }]);
    if (logErr) console.error('Kayıt talep listesine yazılamadı:', logErr.message);

    res.status(201).json({ success: true, ...auth.buildSession({ clinic, staff: null }) });
  } catch (err) {
    sendError(res, err);
  }
});

// Herkese açık işletme bilgisi: randevu sitesiyle aynı RPC'ler, aynı alan listesi
app.get('/api/clinics', async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const matches = (value, wanted) => !wanted || String(value || '').toLocaleLowerCase('tr-TR').includes(String(wanted).toLocaleLowerCase('tr-TR'));
  try {
    const { data, error } = await supabase.rpc('public_list_clinics');
    if (error) throw error;
    res.json((data || []).filter((c) => matches(c.city, req.query.city) && matches(c.district, req.query.district)));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/clinics/by-slug/:slug', async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  try {
    const { data, error } = await supabase.rpc('public_get_clinic', { p_slug: req.params.slug });
    if (error) throw error;
    if (!data) return res.status(404).json({ error: "İşletme bulunamadı." });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// Klinik Ayarlarını Güncelle (Tema, Logo, Çalışma Saatleri, Konum, WhatsApp)
app.put('/api/clinics/:id', requireAuth, requireManager, async (req, res) => {
  const { 
    name, owner_name, phone, address, city, district, logo_url, theme_color, 
    work_start_time, work_end_time, working_days, whatsapp_api_key, whatsapp_phone_id, auto_whatsapp_enabled 
  } = req.body;
  if (req.params.id !== getClinicId(req)) return res.status(403).json({ error: "Yalnızca kendi işletmenizi güncelleyebilirsiniz." });

  try {
    const { data, error } = await req.db
      .from('clinics')
      .update({
        name, owner_name, phone, address, city, district, logo_url, theme_color,
        work_start_time, work_end_time, working_days, whatsapp_api_key, whatsapp_phone_id, auto_whatsapp_enabled
      })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(auth.safeClinic(data));
  } catch (err) {
    sendError(res, err);
  }
});

// --- STAFF / PERSONEL & TERAPİSTLER (RBAC) ---
app.get('/api/staff', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  try {
    let query = req.db.from('staff').select('*').order('created_at', { ascending: true });
    if (clinicId) query = query.eq('clinic_id', clinicId);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/staff', requireAuth, requireManager, async (req, res) => {
  const clinicId = getClinicId(req);
  const { full_name, email, phone, role, title, color } = req.body;
  if (!full_name) return res.status(400).json({ error: "Personel adı zorunludur." });

  try {
    const { data, error } = await req.db.from('staff').insert([{
      clinic_id: clinicId,
      full_name,
      email: email || null,
      phone: phone || null,
      role: role || 'therapist',
      title: title || 'Fizyoterapist',
      color: color || '#059669',
      is_active: true
    }]).select();

    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (err) {
    sendError(res, err);
  }
});

app.put('/api/staff/:id', requireAuth, requireManager, async (req, res) => {
  const { full_name, email, phone, role, title, color, is_active } = req.body;
  try {
    const { data, error } = await req.db
      .from('staff')
      .update({ full_name, email, phone, role, title, color, is_active })
      .eq('id', req.params.id)
      .select();

    if (error) throw error;
    sendRow(res, data);
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/staff/:id', requireAuth, requireManager, async (req, res) => {
  try {
    const { error } = await req.db.from('staff').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ message: "Personel başarıyla silindi." });
  } catch (err) {
    sendError(res, err);
  }
});

// --- PATIENTS ---
app.get('/api/patients', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  try {
    let query = req.db.from('patients').select('*').order('created_at', { ascending: false });
    if (clinicId) query = query.eq('clinic_id', clinicId);
    
    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/patients/by-phone/:phone', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  try {
    const cleanedPhone = req.params.phone.replace(/\D/g, '');
    let query = req.db
      .from('patients')
      .select('id, full_name, phone, complaint, total_sessions')
      .ilike('phone', `%${cleanedPhone}%`);
    
    if (clinicId) query = query.eq('clinic_id', clinicId);

    const { data, error } = await query.limit(1).maybeSingle();
    if (error || !data) return res.status(404).json({ error: 'Hasta bulunamadı.' });
    res.json(data);
  } catch (err) {
    res.status(404).json({ error: 'Hasta bulunamadı.' });
  }
});

app.get('/api/patients/:id', requireAuth, async (req, res) => {
  try {
    const { data: patient, error: pErr } = await req.db
      .from('patients').select('*').eq('id', req.params.id).single();
    if (pErr) throw pErr;

    const { data: patientSessions, error: sErr } = await req.db
      .from('sessions')
      .select('*, treatment:treatments(name, price), therapist:staff(id, full_name, title, color)')
      .eq('patient_id', req.params.id)
      .order('session_date', { ascending: true });
    if (sErr) throw sErr;

    const { data: patientPayments, error: payErr } = await req.db
      .from('payments')
      .select('*, session:sessions(session_date, treatment:treatments(name))')
      .eq('patient_id', req.params.id)
      .order('payment_date', { ascending: false });
    if (payErr) throw payErr;

    res.json({ ...patient, sessions: patientSessions, payments: patientPayments });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/patients', requireAuth, async (req, res) => {
  const { full_name, phone, email, age, gender, address, complaint, total_sessions, notes } = req.body;
  if (!full_name || !phone) return res.status(400).json({ error: "Ad Soyad ve Telefon zorunludur." });

  try {
    const { data, error } = await req.db.from('patients').insert([{
      full_name, phone, email, age, gender, address, complaint, total_sessions: total_sessions || 10, notes
    }]).select();
    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (err) {
    sendError(res, err);
  }
});

app.put('/api/patients/:id', requireAuth, async (req, res) => {
  const { full_name, phone, email, age, gender, address, complaint, total_sessions, notes } = req.body;
  try {
    const { data, error } = await req.db
      .from('patients')
      .update({ full_name, phone, email, age, gender, address, complaint, total_sessions, notes })
      .eq('id', req.params.id)
      .select();
    if (error) throw error;
    sendRow(res, data);
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/patients/:id', requireAuth, async (req, res) => {
  try {
    const { error } = await req.db.from('patients').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ message: "Hasta başarıyla silindi." });
  } catch (err) {
    sendError(res, err);
  }
});

// --- TREATMENTS ---
app.get('/api/treatments', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  try {
    let query = req.db.from('treatments').select('*').order('created_at', { ascending: true });
    if (clinicId) query = query.eq('clinic_id', clinicId);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/treatments', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  const { name, price, duration_minutes, assigned_staff_ids } = req.body;
  if (!name || !Number.isFinite(Number(price ?? NaN)) || Number(price) < 0) return res.status(400).json({ error: "Ad ve Fiyat zorunludur." });

  try {
    const payload = {
      clinic_id: clinicId, name, price, duration_minutes: duration_minutes || 60
    };
    if (assigned_staff_ids !== undefined) {
      payload.assigned_staff_ids = assigned_staff_ids;
    }
    let { data, error } = await req.db.from('treatments').insert([payload]).select();
    if (error && error.message?.includes('assigned_staff_ids')) {
      delete payload.assigned_staff_ids;
      const retry = await req.db.from('treatments').insert([payload]).select();
      data = retry.data;
      error = retry.error;
    }
    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (err) {
    sendError(res, err);
  }
});

app.put('/api/treatments/:id', requireAuth, async (req, res) => {
  const { name, price, duration_minutes, assigned_staff_ids } = req.body;
  try {
    const payload = { name, price, duration_minutes };
    if (assigned_staff_ids !== undefined) {
      payload.assigned_staff_ids = assigned_staff_ids;
    }
    let { data, error } = await req.db
      .from('treatments')
      .update(payload)
      .eq('id', req.params.id)
      .select();
    if (error && error.message?.includes('assigned_staff_ids')) {
      delete payload.assigned_staff_ids;
      const retry = await req.db
        .from('treatments')
        .update(payload)
        .eq('id', req.params.id)
        .select();
      data = retry.data;
      error = retry.error;
    }
    if (error) throw error;
    sendRow(res, data);
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/treatments/:id', requireAuth, async (req, res) => {
  try {
    const { error } = await req.db.from('treatments').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ message: "Tedavi başarıyla silindi." });
  } catch (err) {
    sendError(res, err);
  }
});

// --- SESSIONS ---
app.get('/api/sessions', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  try {
    let query = req.db
      .from('sessions')
      .select('*, patient:patients(id, full_name, phone, total_sessions), treatment:treatments(name, price), therapist:staff(id, full_name, title, color)')
      .order('session_date', { ascending: true })
      .order('session_time', { ascending: true });

    if (clinicId) query = query.eq('clinic_id', clinicId);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/sessions', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  const { patient_id, treatment_id, therapist_id, session_date, session_time, notes } = req.body;
  if (!patient_id || !treatment_id || !session_date || !session_time)
    return res.status(400).json({ error: "Eksik alanlar var." });

  try {
    const { data, error } = await req.db.from('sessions').insert([{
      clinic_id: clinicId, patient_id, treatment_id, therapist_id: therapist_id || null, session_date, session_time, notes, status: 'bekliyor'
    }]).select();
    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (err) {
    sendError(res, err);
  }
});

app.put('/api/sessions/:id', requireAuth, async (req, res) => {
  const { status, therapist_id, session_date, session_time, notes } = req.body;
  try {
    const updatePayload = {};
    if (status !== undefined) updatePayload.status = status;
    if (therapist_id !== undefined) updatePayload.therapist_id = therapist_id;
    if (session_date !== undefined) updatePayload.session_date = session_date;
    if (session_time !== undefined) updatePayload.session_time = session_time;
    if (notes !== undefined) updatePayload.notes = notes;

    const { data, error } = await req.db
      .from('sessions').update(updatePayload).eq('id', req.params.id).select();
    if (error) throw error;
    sendRow(res, data);
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/sessions/:id', requireAuth, async (req, res) => {
  try {
    const { error } = await req.db.from('sessions').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ message: "Seans başarıyla silindi." });
  } catch (err) {
    sendError(res, err);
  }
});

// --- PAYMENTS ---
app.get('/api/payments', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  try {
    let query = req.db
      .from('payments')
      .select('*, patient:patients(full_name), session:sessions(session_date, treatment:treatments(name))')
      .order('payment_date', { ascending: false });

    if (clinicId) query = query.eq('clinic_id', clinicId);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/payments', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  const { session_id, patient_id, amount, payment_method, installments } = req.body;
  if (!session_id || !patient_id || !amount || !payment_method)
    return res.status(400).json({ error: "Eksik alanlar var." });

  try {
    const { data, error } = await req.db.from('payments').insert([{
      clinic_id: clinicId, session_id, patient_id, amount, payment_method, installments: installments || 1
    }]).select();
    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (err) {
    sendError(res, err);
  }
});

// --- RECURRING SESSIONS ---
app.post('/api/sessions/recurring', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  const { patient_id, treatment_id, therapist_id, session_time, start_date, repeat_type, repeat_count } = req.body;
  if (!patient_id || !treatment_id || !session_time || !start_date || !repeat_type || !repeat_count)
    return res.status(400).json({ error: "Eksik alanlar var." });

  const STEP_DAYS = { daily: 1, weekly: 7, biweekly: 14 };
  const step = STEP_DAYS[repeat_type];
  const count = Number(repeat_count);
  if (!step) return res.status(400).json({ error: "Geçersiz tekrar türü." });
  if (!Number.isInteger(count) || count < 1 || count > 60)
    return res.status(400).json({ error: "Tekrar sayısı 1-60 arasında olmalı." });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(start_date)))
    return res.status(400).json({ error: "Başlangıç tarihi YYYY-MM-DD olmalı." });

  const sessions = [];
  // Tarih hesabı UTC üzerinden: 'YYYY-MM-DD' UTC gece yarısı olarak okunur, toISOString de UTC verir;
  // böylece sunucu saat dilimi (UTC+3) günü kaydırmaz.
  const start = new Date(`${start_date}T00:00:00Z`);

  for (let i = 0; i < count; i++) {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() + i * step);

    sessions.push({
      clinic_id: clinicId,
      patient_id,
      treatment_id,
      therapist_id: therapist_id || null,
      session_date: d.toISOString().split('T')[0],
      session_time,
      status: 'bekliyor'
    });
  }

  try {
    const { data, error } = await req.db.from('sessions').insert(sessions).select();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// --- SESSION REQUESTS (Hasta Self-Servis Talepleri) ---
app.get('/api/session-requests', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  try {
    let query = req.db
      .from('session_requests')
      .select('*, patient:patients(id, full_name, phone), treatment:treatments(name, price), therapist:staff(id, full_name, title, color)')
      .order('created_at', { ascending: false });

    if (clinicId) query = query.eq('clinic_id', clinicId);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/session-requests', requireAuth, async (req, res) => {
  const clinicId = getClinicId(req);
  const { patient_id, treatment_id, therapist_id, requested_date, requested_time, notes } = req.body;
  if (!patient_id || !treatment_id || !requested_date || !requested_time)
    return res.status(400).json({ error: 'Eksik alanlar var.' });

  try {
    const { data, error } = await req.db.from('session_requests').insert([{
      clinic_id: clinicId, patient_id, treatment_id, therapist_id: therapist_id || null, requested_date, requested_time, notes, status: 'bekliyor'
    }]).select();
    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (err) {
    sendError(res, err);
  }
});

app.put('/api/session-requests/:id', requireAuth, async (req, res) => {
  const { status, rejection_reason, therapist_id } = req.body;
  let createdSessionId = null;

  try {
    const updateData = { status, rejection_reason: rejection_reason || null };
    if (therapist_id !== undefined) updateData.therapist_id = therapist_id;

    // Onayda önce randevu yazılır: saat doluysa talep beklemede kalır, kaybolmaz
    if (status === 'onaylandi') {
      const { data: request, error: readErr } = await req.db
        .from('session_requests').select('*').eq('id', req.params.id).single();
      if (readErr) throw readErr;
      if (request.status !== 'onaylandi') {
        const { data: created, error: sessionErr } = await req.db.from('sessions').insert([{
          clinic_id: request.clinic_id,
          patient_id: request.patient_id,
          treatment_id: request.treatment_id,
          therapist_id: (therapist_id !== undefined ? therapist_id : request.therapist_id) || null,
          session_date: request.requested_date,
          session_time: request.requested_time,
          notes: request.notes,
          status: 'bekliyor'
        }]).select('id').single();
        if (sessionErr) throw sessionErr;
        createdSessionId = created.id;
      }
    }

    const { data: updatedReq, error: updateErr } = await req.db
      .from('session_requests')
      .update(updateData)
      .eq('id', req.params.id)
      .select('*, patient:patients(id, full_name, phone), treatment:treatments(name, price), therapist:staff(id, full_name)')
      .single();
    if (updateErr) throw updateErr;

    res.json(updatedReq);
  } catch (err) {
    // Yalnızca talep güncellenemediyse yazılan randevu geri alınır
    if (createdSessionId) await req.db.from('sessions').delete().eq('id', createdSessionId);
    sendError(res, err);
  }
});

// --- AUTOMATIC WHATSAPP BUSINESS API INTEGRATION ---
app.post('/api/whatsapp/send-template', requireAuth, requireLiveSession, async (req, res) => {
  const { to_phone, type, patient_name, date, time, therapist_name, treatment_name } = req.body;
  if (!to_phone) return res.status(400).json({ error: "Telefon numarası zorunludur." });

  try {
    // Anahtar kapalı tabloda durur (20261225_02); tarayıcıya yalnızca maskesi gider
    const clinicConfig = req.live.clinic;
    if (auth.trialEnded(clinicConfig)) return res.status(403).json({ error: TRIAL_ENDED });
    const { data: secret } = await supabase.from('clinic_private').select('whatsapp_api_key').eq('clinic_id', clinicConfig.id).maybeSingle();
    const whatsappKey = secret?.whatsapp_api_key || null;

    const { renderMessage } = await import('./lib/messageUtils.mjs');
    const messageText = renderMessage(type, {
      ad: patient_name, tarih: date, saat: time, hizmet: treatment_name, personel: therapist_name, isletme: clinicConfig.name
    }, clinicSettings(clinicConfig).message_templates);

    // 2. Eğer WhatsApp Cloud API Key tanımlıysa doğrudan Meta Graph API'ye POST et
    if (clinicConfig.auto_whatsapp_enabled && whatsappKey && clinicConfig.whatsapp_phone_id) {
      const cleanedPhone = to_phone.replace(/\D/g, '');
      const fullPhone = cleanedPhone.startsWith('90') ? cleanedPhone : `90${cleanedPhone.replace(/^0/, '')}`;

      await axios.post(
        `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || 'v26.0'}/${clinicConfig.whatsapp_phone_id}/messages`,
        {
          messaging_product: "whatsapp",
          to: fullPhone,
          type: "text",
          text: { body: messageText }
        },
        {
          headers: {
            Authorization: `Bearer ${whatsappKey}`,
            'Content-Type': 'application/json'
          }
        }
      );

      return res.json({ success: true, mode: 'cloud_api', message: messageText });
    }

    // API Key yoksa simülasyon ve Web URL'i döndür
    const webUrl = `https://wa.me/90${to_phone.replace(/\D/g, '').replace(/^0/, '')}?text=${encodeURIComponent(messageText)}`;
    res.json({ success: true, mode: 'web_fallback', message: messageText, webUrl });
  } catch (err) {
    console.error("WhatsApp gönderme hatası:", err.response?.data?.error?.message || err.message);
    if (err.response) return res.status(502).json({ error: 'WhatsApp mesajı göndermedi. Ayarlardaki anahtarı ve numara kimliğini kontrol edin.' });
    sendError(res, err);
  }
});

// =========================================================
// SUPERADMIN API ROTalARI (/api/superadmin/*)
// =========================================================

// 1. Superadmin Giriş (.env'deki SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD; veritabanı yedeği kaldırıldı)
app.post('/api/superadmin/login', loginLimiter, async (req, res) => {
  if (!auth.isAuthConfigured()) {
    return res.status(503).json({ error: "Sunucuda SUPABASE_JWT_SECRET yapılandırılmamış." });
  }
  if (!SUPERADMIN_PASSWORD || SUPERADMIN_PASSWORD.length < 12) {
    return res.status(503).json({ error: "Sunucuda en az 12 karakterlik SUPERADMIN_PASSWORD yapılandırılmamış." });
  }

  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: "E-posta ve şifre zorunludur." });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const expectedEmail = SUPERADMIN_EMAIL || 'admin@fizyotim.com';
  const emailOk = safeCompare(cleanEmail, expectedEmail);
  const passOk = safeCompare(String(password), SUPERADMIN_PASSWORD);
  if (!emailOk || !passOk) {
    return res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
  }
  if (SUPERADMIN_TOTP_SECRET && !auth.verifyTotp(SUPERADMIN_TOTP_SECRET, req.body.code)) {
    return res.status(401).json({ code: 'totp_required', error: req.body.code ? 'Doğrulama kodu hatalı.' : 'Doğrulama uygulamanızdaki 6 haneli kodu girin.' });
  }

  const { token, expires_at } = auth.signSuperAdminToken(expectedEmail);
  res.json({
    success: true,
    superadmin: { id: 'superadmin-env-master', email: expectedEmail, full_name: 'Sistem Yöneticisi', role: 'superadmin' },
    token,
    expires_at
  });
});

// 2. Superadmin Yetki Doğrulama
app.get('/api/superadmin/me', verifySuperAdmin, (req, res) => {
  res.json({ authenticated: true, role: 'superadmin' });
});

// Tek sorgu en fazla 1000 satır döner; toplam için sayfa sayfa okunur
async function sumAllPayments() {
  let total = 0;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('payments').select('amount').order('id').range(from, from + 999);
    if (error) throw error;
    for (const p of data || []) total += Number(p.amount) || 0;
    if (!data || data.length < 1000) return total;
  }
}

// 3. Platform Genel İstatistikleri (KPIs)
app.get('/api/superadmin/stats', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    // Paralel sorgular ile platform metriklerini çek
    const [
      { data: clinics, error: cErr },
      { count: staffCount },
      { count: patientsCount },
      { count: sessionsCount },
      totalPlatformTurnover,
      { data: demoRequests }
    ] = await Promise.all([
      supabase.from('clinics').select('id, status, plan, created_at, working_schedule, working_days'),
      supabase.from('staff').select('*', { count: 'exact', head: true }),
      supabase.from('patients').select('*', { count: 'exact', head: true }),
      supabase.from('sessions').select('*', { count: 'exact', head: true }),
      sumAllPayments(),
      supabase.from('demo_requests').select('id, status, created_at')
    ]);

    if (cErr) throw cErr;

    const totalClinics = clinics?.length || 0;
    const activeClinics = clinics?.filter(c => c.status === 'aktif')?.length || 0;
    const trialClinics = clinics?.filter(c => c.status === 'deneme')?.length || 0;
    const passiveClinics = clinics?.filter(c => c.status === 'pasif')?.length || 0;

    // Tahmini Aylık Gelir (MRR) - Standart: 250₺/ay, Yıllık/Premium: 166₺/ay (2.000₺/yıl), Kurumsal: 1.000₺/ay
    const estimatedMRR = clinics?.reduce((total, c) => {
      if (c.status !== 'aktif') return total;
      if (c.plan === 'kurumsal') return total + 1000;
      if (c.plan === 'premium' || c.plan === 'yillik') return total + 166;
      return total + 250;
    }, 0) || 0;

    // Sektör / Branş Dağılımı Hesaplama
    const sectorBreakdown = Object.fromEntries(VALID_SECTORS.map((key) => [key, 0]));

    clinics?.forEach(c => {
      const sec = clinicSettings(c).sector_type || 'fizyoterapi';
      if (sectorBreakdown[sec] !== undefined) {
        sectorBreakdown[sec]++;
      } else {
        sectorBreakdown.fizyoterapi++;
      }
    });

    const totalDemos = demoRequests?.length || 0;
    const pendingDemos = demoRequests?.filter(d => !d.status || d.status === 'bekliyor')?.length || 0;

    res.json({
      clinics: {
        total: totalClinics,
        active: activeClinics,
        trial: trialClinics,
        passive: passiveClinics
      },
      sectorBreakdown,
      staffCount: staffCount || 0,
      patientsCount: patientsCount || 0,
      sessionsCount: sessionsCount || 0,
      totalPlatformTurnover,
      estimatedMRR,
      demos: {
        total: totalDemos,
        pending: pendingDemos
      }
    });
  } catch (err) {
    sendError(res, err);
  }
});

// 4. Tüm Klinikler Listesi (Detaylı)
app.get('/api/superadmin/clinics', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    const { data: clinics, error } = await supabase
      .from('clinics')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json((clinics || []).map(auth.safeClinic));
  } catch (err) {
    sendError(res, err);
  }
});

// Sektör Hizmetleri & Unvan Şablonları (Modüler Çoklu Sektör Otomasyonu)
const DEFAULT_SECTOR_SERVICES = {
  fizyoterapi: [
    { name: 'Manuel Terapi & Mobilizasyon', price: 1200, duration_minutes: 60 },
    { name: 'Klinik Reformer Pilates', price: 900, duration_minutes: 50 },
    { name: 'Skolyoz (3D Schroth) Terapisi', price: 1300, duration_minutes: 60 },
    { name: 'Ortopedik & Sporcu Rehabilitasyonu', price: 1250, duration_minutes: 60 },
    { name: 'Kuru İğneleme & Miyofasiyal Terapi', price: 1000, duration_minutes: 45 }
  ],
  diyetisyen: [
    { name: 'İlk Muayene & Beslenme Öyküsü Analizi', price: 1200, duration_minutes: 60 },
    { name: 'InBody Profesyonel Vücut Analizi', price: 500, duration_minutes: 20 },
    { name: 'Haftalık Kilo Kontrol & Takip Seansı', price: 700, duration_minutes: 30 },
    { name: 'Sporcu & Performans Beslenme Programı', price: 1400, duration_minutes: 50 },
    { name: 'Fonksiyonel & Eliminasyon Diyeti Planlaması', price: 1500, duration_minutes: 60 }
  ],
  psikoloji: [
    { name: 'Bireysel Yetişkin Psikoterapisi', price: 1500, duration_minutes: 50 },
    { name: 'Çift & Aile Terapisi Seansı', price: 2000, duration_minutes: 60 },
    { name: 'Bilişsel Davranışçı Terapi (BDT)', price: 1500, duration_minutes: 50 },
    { name: 'Çocuk & Ergen Danışmanlığı', price: 1400, duration_minutes: 50 },
    { name: 'Online Terapi Görüşmesi', price: 1300, duration_minutes: 50 }
  ],
  pilates: [
    { name: 'Birebir (1:1) Reformer Pilates Dersi', price: 850, duration_minutes: 50 },
    { name: 'Düet Reformer Dersi (2 Kişilik)', price: 1200, duration_minutes: 50 },
    { name: 'Klinik & Postür Düzeltme Pilatesi', price: 950, duration_minutes: 50 },
    { name: 'Hamile (Prenatal) Pilatesi', price: 900, duration_minutes: 50 },
    { name: 'Postür & Esneklik Değerlendirmesi', price: 600, duration_minutes: 30 }
  ],
  guzellik: [
    { name: 'Medikal Cilt Bakımı & Hydrafacial', price: 1500, duration_minutes: 60 },
    { name: 'Buz Lazer Epilasyon (Tüm Vücut)', price: 2500, duration_minutes: 60 },
    { name: 'Bölgesel İncelme & G5 Masajı', price: 800, duration_minutes: 40 },
    { name: 'Dermapen & Kolajen Protokolü', price: 1800, duration_minutes: 50 },
    { name: 'Kaş & Kirpik Laminasyon Bakımı', price: 750, duration_minutes: 45 }
  ],
  dis: [
    { name: 'Genel Diş Muayenesi & Röntgen Teşhis', price: 600, duration_minutes: 30 },
    { name: 'Ultrasonik Diş Taşı Temizliği & Polisaj', price: 1200, duration_minutes: 45 },
    { name: 'Kompozit Estetik Dolgu', price: 1500, duration_minutes: 45 },
    { name: 'Ofis Tipi Lazer Diş Beyazlatma (Bleaching)', price: 4000, duration_minutes: 60 },
    { name: 'Kök Kanal Tedavisi (Tek Seans)', price: 2500, duration_minutes: 60 }
  ],
  dil_konusma: [
    { name: 'Kapsamlı Dil ve Konuşma Değerlendirmesi', price: 1500, duration_minutes: 60 },
    { name: 'Artikülasyon & Fonolojik Terapi', price: 1200, duration_minutes: 45 },
    { name: 'Kekemelik & Akıcılık Bozukluğu Terapisi', price: 1300, duration_minutes: 45 },
    { name: 'Gecikmiş Dil ve Konuşma Seansı', price: 1200, duration_minutes: 45 },
    { name: 'Ses Terapisi & Vokal Hijyen Eğitimi', price: 1250, duration_minutes: 45 }
  ],
  berber: [
    { name: 'Anatomik Saç Kesimi & Yıkama', price: 450, duration_minutes: 40 },
    { name: 'Sakal Tasarımı & Sıcak Havlu Tıraşı', price: 250, duration_minutes: 25 },
    { name: 'Saç + Sakal + Yıkama Komple Bakım', price: 650, duration_minutes: 60 },
    { name: 'Buharlı Cilt Bakımı & Siyah Maske', price: 400, duration_minutes: 30 },
    { name: 'VIP Damat Paketi (Komple Bakım)', price: 2500, duration_minutes: 90 }
  ],
  hali_saha: [
    { name: 'Akşam Maç Saati Kiralama (Işıklı 60 dk)', price: 2200, duration_minutes: 60 },
    { name: 'Gündüz Saha Kiralama (60 dk)', price: 1600, duration_minutes: 60 },
    { name: 'Aylık Abone Takım Maç Saati', price: 2000, duration_minutes: 60 },
    { name: '8x8 Büyük Saha Maç Rezervasyonu', price: 2800, duration_minutes: 60 },
    { name: 'Kurumsal Turnuva & Hakemli Maç', price: 3500, duration_minutes: 60 }
  ],
  kort: [
    { name: 'Kort Kiralama (60 dk)', price: 900, duration_minutes: 60 },
    { name: 'Kort Kiralama – Işıklı (60 dk)', price: 1100, duration_minutes: 60 },
    { name: 'Özel Ders (60 dk)', price: 1500, duration_minutes: 60 },
    { name: 'Grup Dersi (90 dk)', price: 700, duration_minutes: 90 }
  ],
  genel: [
    { name: 'Standart Hizmet (30 dk)', price: 500, duration_minutes: 30 },
    { name: 'Uzun Hizmet (60 dk)', price: 900, duration_minutes: 60 },
    { name: 'Ön Görüşme (15 dk)', price: 0, duration_minutes: 15 }
  ]
};
// Not: Bu liste shared/sectorUtils.js içindeki sampleServices ile aynı tutulmalı.

const SECTOR_STAFF_TITLES = {
  fizyoterapi: 'Klinik Sahibi / Baş Fzt.',
  diyetisyen: 'Klinik Sahibi / Baş Dyt.',
  psikoloji: 'Klinik Sahibi / Uzm. Psk.',
  pilates: 'Stüdyo Sahibi / Baş Eğitmen',
  guzellik: 'Merkez Sahibi / Uzm. Estetisyen',
  dis: 'Klinik Sahibi / Dt.',
  dil_konusma: 'Merkez Sahibi / Uzm. DKT',
  berber: 'Salon Sahibi / Baş Usta',
  hali_saha: 'Açık / Kapalı Saha',
  kort: 'Tesis Sorumlusu',
  genel: 'İşletme Sahibi'
};

const VALID_SECTORS = Object.keys(DEFAULT_SECTOR_SERVICES);

const RESOURCE_SECTORS = { hali_saha: 'Saha 1 (Ana Saha)', kort: 'Kort 1' }; // takvimi kişi değil saha/kort olan sektörler
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// Ayarların tek okuma noktası (shared/sectorUtils.js getClinicSettings ile aynı kural:
// işletmenin kaydettiği working_days önceliklidir; hasta listesi yalnızca working_schedule'da güncellenir).
function clinicSettings(row) {
  const schedule = isPlainObject(row?.working_schedule) ? row.working_schedule : {};
  const days = isPlainObject(row?.working_days) ? row.working_days : {};
  const merged = { ...(Array.isArray(row?.working_days) ? { active_days: row.working_days } : {}), ...schedule, ...days };
  if (Array.isArray(schedule.tenant_patient_ids)) merged.tenant_patient_ids = schedule.tenant_patient_ids;
  return merged;
}

async function seedSectorServicesForClinic(clinicId, sectorType, ownerStaffId = null) {
  const services = DEFAULT_SECTOR_SERVICES[sectorType] || DEFAULT_SECTOR_SERVICES.genel;
  const { data, error } = await supabase.from('treatments').insert(services.map((s) => ({
    clinic_id: clinicId,
    ...s,
    assigned_staff_ids: ownerStaffId ? [ownerStaffId] : []
  }))).select();
  if (error) throw error;
  return data || [];
}

const TR_LETTERS = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
const slugify = (text) => String(text || '').toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (ch) => TR_LETTERS[ch])
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

const badRequest = (message, status = 400) => Object.assign(new Error(message), { status });

/**
 * İşletme hesabı açmanın tek yolu: siteden kayıt, süper admin ve talepten dönüştürme bunu kullanır.
 * Hesap ya eksiksiz açılır (işletme + giriş + ilk personel + hizmetler) ya da hiç açılmaz.
 * db: clinics satırının yazılacağı istemci (süper adminde yöneticinin token'ı, kayıtta service role).
 */
async function createClinicAccount(db, input) {
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const name = text(input.name, 150);
  const ownerName = text(input.owner_name, 100);
  const email = text(input.email, 150).toLowerCase();
  const phone = String(input.phone || '').replace(/\D/g, '').slice(0, 13);
  const sector = input.sector_type || 'genel';
  if (!name || !ownerName || !email || !input.password) throw badRequest('İşletme adı, yetkili adı, e-posta ve şifre zorunludur.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw badRequest('Geçerli bir e-posta adresi girin.');
  const pwErr = auth.validatePassword(input.password);
  if (pwErr) throw badRequest(pwErr);
  if (!VALID_SECTORS.includes(sector)) throw badRequest('Geçersiz iş türü.');
  if (!['aktif', 'deneme', 'pasif'].includes(input.status)) throw badRequest('Geçersiz durum.');
  if (!['standart', 'premium', 'kurumsal'].includes(input.plan)) throw badRequest('Geçersiz paket.');

  const { data: clash, error: clashErr } = await supabase.from('app_credentials').select('id').eq('email', email).maybeSingle();
  if (clashErr) throw clashErr;
  if (clash) throw badRequest('Bu e-posta adresiyle açılmış bir hesap zaten var.', 409);

  const isResource = Boolean(RESOURCE_SECTORS[sector]);
  const settings = {
    sector_type: sector,
    active_days: ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', ...(isResource ? ['Paz'] : [])],
    break_enabled: !isResource,
    break_start: '12:30',
    break_end: '13:30',
    session_locations: isResource || ['berber', 'genel'].includes(sector) ? ['klinik'] : ['klinik', 'online'],
    // Yalnızca true/false değerler alınır; bilinmeyen anahtarları arayüz yok sayar
    ...(isPlainObject(input.modules)
      ? { modules: Object.fromEntries(Object.entries(input.modules).filter(([, on]) => typeof on === 'boolean')) }
      : {})
  };
  const { data: clinic, error } = await db.from('clinics').insert([{
    name,
    slug: slugify(input.slug) || `${slugify(name).slice(0, 36) || 'isletme'}-${crypto.randomInt(1000, 10000)}`,
    owner_name: ownerName,
    phone,
    email,
    password: '[tasindi]', // şifre app_credentials'ta bcrypt olarak tutulur
    status: input.status,
    plan: input.plan,
    ...(input.trial_ends_at ? { trial_ends_at: input.trial_ends_at } : {}),
    city: text(input.city, 60) || 'İstanbul',
    district: text(input.district, 60) || 'Merkez',
    address: text(input.address, 300) || null,
    logo_url: text(input.logo_url, 500) || null,
    notes: text(input.notes, 4000) || null,
    theme_color: /^#[0-9a-f]{6}$/i.test(input.theme_color || '') ? input.theme_color : '#386e5e',
    work_start_time: isResource ? '10:00' : '09:00',
    work_end_time: isResource ? '24:00' : '19:00',
    working_days: settings,
    working_schedule: settings
  }]).select().single();
  if (error) throw error;

  try {
    await auth.upsertCredential(supabase, { clinicId: clinic.id, email, password: input.password });
    const { data: staff, error: staffErr } = await supabase.from('staff').insert([
      {
        clinic_id: clinic.id,
        full_name: RESOURCE_SECTORS[sector] || ownerName,
        role: 'admin',
        title: SECTOR_STAFF_TITLES[sector],
        color: clinic.theme_color,
        email,
        phone: phone || null,
        is_active: true
      },
      ...(sector === 'hali_saha' ? [{ clinic_id: clinic.id, full_name: 'Saha 2', role: 'therapist', title: 'Halı Saha', color: '#4b7a9c', email: null, phone: null, is_active: true }] : [])
    ]).select();
    if (staffErr) throw staffErr;
    // Saha / kortta hizmet her kaynakta verilir; kişi atanmaz
    if (input.seed_services !== false) await seedSectorServicesForClinic(clinic.id, sector, isResource ? null : staff[0].id);
  } catch (err) {
    await supabase.from('clinics').delete().eq('id', clinic.id);
    throw err;
  }
  return clinic;
}

const markRequestOpened = (id, clinic) => supabase.from('demo_requests')
  .update({ status: 'demo_acildi', admin_notes: `Hesap açıldı: ${clinic.name} (${clinic.email})` }).eq('id', id);

// 5. Yeni işletme aç. demo_request_id verilirse o talep "hesap açıldı" olarak işaretlenir.
app.post('/api/superadmin/clinics', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const body = req.body || {};
  try {
    const clinic = await createClinicAccount(req.db, { ...body, status: body.status || 'aktif', plan: body.plan || 'standart' });
    if (body.demo_request_id) {
      const { error } = await markRequestOpened(body.demo_request_id, clinic);
      if (error) console.error('Talep işaretlenemedi:', error.message);
    }
    res.status(201).json(auth.safeClinic(clinic));
  } catch (err) {
    sendError(res, err);
  }
});

// 6. Klinik Durumu Değiştir (Aktif / Pasif / Deneme)
app.put('/api/superadmin/clinics/:id/status', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const { status } = req.body;

  if (!['aktif', 'pasif', 'deneme'].includes(status)) {
    return res.status(400).json({ error: "Geçersiz durum değeri." });
  }

  try {
    const { data, error } = await req.db
      .from('clinics')
      .update({ status })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(auth.safeClinic(data));
  } catch (err) {
    sendError(res, err);
  }
});

// 7. Klinik Abonelik Planı Değiştir
app.put('/api/superadmin/clinics/:id/plan', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const { plan } = req.body;

  if (!['standart', 'premium', 'kurumsal'].includes(plan)) {
    return res.status(400).json({ error: "Geçersiz plan." });
  }

  try {
    const { data, error } = await req.db
      .from('clinics')
      .update({ plan })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(auth.safeClinic(data));
  } catch (err) {
    sendError(res, err);
  }
});

// 8. Klinik Şifresi Sıfırla
app.put('/api/superadmin/clinics/:id/reset-password', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const { new_password } = req.body;

  const resetErr = auth.validatePassword(new_password);
  if (resetErr) return res.status(400).json({ error: resetErr });

  try {
    const { data, error } = await supabase
      .from('clinics')
      .select('id, name, email')
      .eq('id', req.params.id)
      .single();

    if (error) throw error;
    await auth.upsertCredential(supabase, { clinicId: data.id, email: data.email, password: new_password });
    const { error: logErr } = await supabase.from('admin_audit_log').insert([{ actor: req.superadmin.email || 'süper admin', action: 'sifre', clinic_id: data.id, clinic_name: data.name }]);
    if (logErr) console.error('İşlem geçmişi yazılamadı:', logErr.message);
    res.json({ message: "Şifre güncellendi.", clinic: { id: data.id, name: data.name, email: data.email } });
  } catch (err) {
    sendError(res, err);
  }
});

// 9. Klinik Sil (Tüm bağlı veriler cascade silinir)
app.delete('/api/superadmin/clinics/:id', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    const { error } = await req.db
      .from('clinics')
      .delete()
      .eq('id', req.params.id);

    if (error) throw error;
    res.json({ message: "Klinik başarıyla silindi." });
  } catch (err) {
    sendError(res, err);
  }
});

// 9b. Klinik Sektör / Branş Değiştir
app.put('/api/superadmin/clinics/:id/sector', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const { sector_type } = req.body;

  if (!VALID_SECTORS.includes(sector_type)) {
    return res.status(400).json({ error: "Geçersiz sektör türü." });
  }

  try {
    const { data: currentClinic, error: fetchErr } = await supabase
      .from('clinics')
      .select('working_schedule, working_days')
      .eq('id', req.params.id)
      .single();

    if (fetchErr) throw fetchErr;

    const updatedSchedule = { ...clinicSettings(currentClinic), sector_type };
    if (clinicSettings(currentClinic).sector_type !== sector_type) {
      // Yeni sektörün kendi terimleri ve modül varsayılanları geçerli olsun
      delete updatedSchedule.modules;
      delete updatedSchedule.custom_terms;
    }

    const { data, error } = await req.db
      .from('clinics')
      .update({ working_schedule: updatedSchedule, working_days: updatedSchedule })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ success: true, message: "Klinik sektörü güncellendi.", clinic: auth.safeClinic(data) });
  } catch (err) {
    sendError(res, err);
  }
});

// 9c. Kliniğe Sektör Hizmetlerini Tek Tıkla Yükle (Seed)
app.post('/api/superadmin/clinics/:id/seed-services', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const clinicId = req.params.id;
  const { sector_type } = req.body || {};

  try {
    let targetSector = sector_type;
    if (!targetSector) {
      const { data: clinic } = await supabase
        .from('clinics')
        .select('working_schedule, working_days')
        .eq('id', clinicId)
        .single();
      targetSector = clinicSettings(clinic).sector_type || 'fizyoterapi';
    }

    const { data: staffList } = await supabase.from('staff').select('id').eq('clinic_id', clinicId).limit(1);
    const firstStaffId = staffList?.[0]?.id || null;
    const data = await seedSectorServicesForClinic(clinicId, targetSector, firstStaffId);

    res.json({
      success: true,
      message: `${data.length} adet sektör hizmeti başarıyla tanımlandı.`,
      count: data.length,
      treatments: data
    });
  } catch (err) {
    sendError(res, err);
  }
});

// 10. Gelen Demo Başvuruları Listesi
app.get('/api/superadmin/demo-requests', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    const { data, error } = await supabase
      .from('demo_requests')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    sendError(res, err);
  }
});

// 11. Demo Başvuru Durumunu Güncelle
app.put('/api/superadmin/demo-requests/:id', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const { status, notes } = req.body;

  try {
    const updatePayload = {};
    if (status) updatePayload.status = status;
    if (notes !== undefined) updatePayload.notes = notes;

    const { data, error } = await supabase
      .from('demo_requests')
      .update(updatePayload)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// 12. Demo Başvurusunu Tek Tıkla Kliniğe Dönüştür!
app.post('/api/superadmin/demo-requests/:id/convert', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    const { data: demo, error: demoErr } = await supabase
      .from('demo_requests')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (demoErr || !demo) return res.status(404).json({ error: "Demo başvurusu bulunamadı." });

    if (!demo.email) return res.status(400).json({ error: 'Bu talepte e-posta yok. Hesabı "Yeni işletme" formundan açın.' });
    const tempPassword = crypto.randomBytes(9).toString('base64url'); // 12 karakter, tahmin edilemez

    const { sector_type } = req.body || {};
    let chosenSector = sector_type;
    if (!chosenSector) {
      const combined = `${demo.clinic_name || ''} ${demo.notes || ''}`.toLowerCase();
      if (combined.includes('diyet')) chosenSector = 'diyetisyen';
      else if (combined.includes('pilates') || combined.includes('yoga') || combined.includes('reformer')) chosenSector = 'pilates';
      else if (combined.includes('psikol')) chosenSector = 'psikoloji';
      else if (combined.includes('güzellik') || combined.includes('lazer') || combined.includes('estetik')) chosenSector = 'guzellik';
      else if (combined.includes('diş') || combined.includes('dental')) chosenSector = 'dis';
      else if (combined.includes('dil ') || combined.includes('konuşma')) chosenSector = 'dil_konusma';
      else if (combined.includes('berber') || combined.includes('kuaför')) chosenSector = 'berber';
      else if (combined.includes('halı saha') || combined.includes('futbol')) chosenSector = 'hali_saha';
      else if (combined.includes('tenis') || combined.includes('padel') || combined.includes('squash')) chosenSector = 'kort';
      else if (combined.includes('fizyo') || combined.includes('fizik tedavi')) chosenSector = 'fizyoterapi';
      else chosenSector = 'genel';
    }

    const clinic = await createClinicAccount(req.db, {
      name: demo.clinic_name || demo.full_name,
      owner_name: demo.full_name,
      phone: demo.phone,
      email: demo.email,
      password: tempPassword,
      city: demo.city,
      sector_type: chosenSector,
      status: 'deneme',
      plan: demo.plan === 'yillik-kampanya' ? 'premium' : (demo.plan === 'ozel-teklif' ? 'kurumsal' : 'standart')
    });
    await markRequestOpened(req.params.id, clinic);

    res.json({
      success: true,
      message: 'Hesap açıldı.',
      clinic: auth.safeClinic(clinic),
      credentials: { email: clinic.email, password: tempPassword, portal_url: `${BOOKING_URL}/?clinic=${clinic.slug}` }
    });
  } catch (err) {
    sendError(res, err);
  }
});

// 13. Demo Başvuru Sil
app.delete('/api/superadmin/demo-requests/:id', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    const { error } = await supabase
      .from('demo_requests')
      .delete()
      .eq('id', req.params.id);

    if (error) throw error;
    res.json({ message: "Başvuru silindi." });
  } catch (err) {
    sendError(res, err);
  }
});

// 14. Yeni Sistem Duyurusu Yayınla
app.post('/api/superadmin/announcements', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const { title, message, type = 'info' } = req.body;

  if (!title || !message) {
    return res.status(400).json({ error: "Başlık ve mesaj zorunludur." });
  }

  try {
    const { data, error } = await supabase
      .from('announcements')
      .insert([{ title, message, type, is_active: true }])
      .select()
      .single();

    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// 15. Sistem Duyurusunu Kaldır
app.delete('/api/superadmin/announcements/:id', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    const { error } = await supabase
      .from('announcements')
      .delete()
      .eq('id', req.params.id);

    if (error) throw error;
    res.json({ message: "Duyuru kaldırıldı." });
  } catch (err) {
    sendError(res, err);
  }
});

app.listen(port, () => {
  console.log(`Sunucu http://localhost:${port} adresinde çalışıyor`);
});
