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
const { requireManager } = auth;

// Giriş denemeleri: IP başına 15 dakikada 20 istek (hesap bazlı kilit ayrıca auth.js'te)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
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

const sendError = (res, err) => {
  // sessions_no_overlap (20261225_01_cakisma.sql) üst üste binen randevuyu reddetti
  if (err.code === '23P01') return res.status(409).json({ error: 'Bu saat dolu: başka bir randevuyla çakışıyor.' });
  return res.status(err.status || 500).json({ error: err.message });
};

// Superadmin yetkilendirme: Supabase JWT (app_role=superadmin) veya sunucu anahtarı
const verifySuperAdmin = async (req, res, next) => {
  const claims = auth.verifyToken(auth.bearer(req));
  if (claims && claims.app_role === 'superadmin') {
    req.superadmin = claims;
    return next();
  }
  const superKey = req.headers['x-superadmin-key'];
  if (superKey && SUPERADMIN_SECRET.length >= 16 && safeCompare(String(superKey).trim(), SUPERADMIN_SECRET)) {
    req.superadmin = { id: 'superadmin-key', role: 'superadmin' };
    return next();
  }
  return res.status(403).json({ error: "Yetkisiz erişim: Geçerli Superadmin oturumu gereklidir." });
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
app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const { data: clinic } = await supabase.from('clinics').select('*').eq('id', req.auth.clinic_id).maybeSingle();
    if (!clinic || clinic.status === 'pasif') return res.status(401).json({ error: 'Oturum geçersiz.' });
    let staff = null;
    if (req.auth.staff_id) {
      const { data } = await supabase.from('staff').select('*').eq('id', req.auth.staff_id).maybeSingle();
      if (!data || data.clinic_id !== clinic.id || data.is_active === false) return res.status(401).json({ error: 'Oturum geçersiz.' });
      staff = data;
    }
    res.json(auth.buildSession({ clinic, staff }));
  } catch (err) {
    sendError(res, err);
  }
});

// Kendi şifresini değiştirme (sahip veya personel)
app.put('/api/auth/password', loginLimiter, requireAuth, async (req, res) => {
  const { current_password, new_password } = req.body || {};
  try {
    const email = req.auth.email;
    const check = await auth.authenticate(supabase, email, current_password);
    if (check.error) return res.status(check.status === 401 ? 400 : check.status).json({ error: check.status === 401 ? 'Mevcut şifre hatalı.' : check.error });
    if (check.clinic.id !== req.auth.clinic_id || (check.staff?.id || null) !== (req.auth.staff_id || null)) {
      return res.status(403).json({ error: 'Yetkisiz işlem.' });
    }
    await auth.upsertCredential(supabase, { clinicId: req.auth.clinic_id, staffId: req.auth.staff_id || null, email, password: new_password });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err);
  }
});

// Personel giriş şifresi belirleme (yalnızca sahip / yönetici)
app.put('/api/staff/:id/password', requireAuth, requireManager, async (req, res) => {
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


// Self-Serve 30 Saniyede Ücretsiz Hesap Açma (14 Günlük Deneme + Otomatik Hizmet Kurulumu)
app.post('/api/auth/register-clinic', signupLimiter, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const {
    clinic_name,
    owner_name,
    phone = '',
    email,
    password,
    city = 'İstanbul',
    sector_type = 'fizyoterapi'
  } = req.body || {};

  if (!clinic_name || !owner_name || !email || !password) {
    return res.status(400).json({ error: "İşletme adı, yetkili adı, e-posta ve şifre zorunludur." });
  }
  const pwErr = auth.validatePassword(password);
  if (pwErr) return res.status(400).json({ error: pwErr });
  if (!auth.isAuthConfigured()) return res.status(503).json({ error: "Sunucuda SUPABASE_JWT_SECRET yapılandırılmamış." });

  const cleanEmail = String(email).trim().toLowerCase();
  const chosenSector = VALID_SECTORS.includes(sector_type) ? sector_type : 'fizyoterapi';
  const isPitch = chosenSector === 'hali_saha';

  try {
    const { data: existing } = await supabase
      .from('clinics')
      .select('id')
      .eq('email', cleanEmail)
      .maybeSingle();
    const { data: existingCred } = await supabase
      .from('app_credentials')
      .select('id')
      .ilike('email', cleanEmail)
      .maybeSingle();

    if (existing || existingCred) {
      return res.status(409).json({ error: "Bu e-posta adresi ile kayıtlı bir işletme zaten bulunuyor." });
    }

    const trMap = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', Ö: 'o', Ş: 's', Ü: 'u' };
    const generatedSlug = String(clinic_name)
      .split('')
      .map(ch => trMap[ch] || ch)
      .join('')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) + '-' + Math.floor(1000 + Math.random() * 9000);

    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const working_schedule = {
      sector_type: chosenSector,
      trial_ends_at: trialEndsAt,
      active_days: isPitch ? ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] : ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
      break_enabled: !RESOURCE_SECTORS[chosenSector],
      break_start: '12:30',
      break_end: '13:30',
      session_locations: ['hali_saha', 'kort', 'berber', 'genel'].includes(chosenSector) ? ['klinik'] : ['klinik', 'online'],
      tenant_treatment_ids: [],
      tenant_patient_ids: []
    };

    const { data: newClinic, error: clinicErr } = await supabase
      .from('clinics')
      .insert([{
        name: String(clinic_name).trim(),
        slug: generatedSlug,
        owner_name: String(owner_name).trim(),
        phone: String(phone || '').replace(/\D/g, '').slice(0, 11),
        email: cleanEmail,
        password: '[tasindi]', // şifre app_credentials'ta bcrypt olarak tutulur
        status: 'deneme',
        plan: 'standart',
        city: city || 'İstanbul',
        district: 'Merkez',
        theme_color: isPitch ? '#16a34a' : (chosenSector === 'berber' ? '#d97706' : '#059669'),
        work_start_time: isPitch ? '10:00' : '09:00',
        work_end_time: isPitch ? '23:59' : '19:00',
        working_days: working_schedule,
        working_schedule
      }])
      .select()
      .single();

    if (clinicErr) throw clinicErr;

    let ownerStaffId = null;
    try {
      const { data: st } = await supabase
        .from('staff')
        .insert([{
          clinic_id: newClinic.id,
          full_name: RESOURCE_SECTORS[chosenSector] || String(owner_name).trim(),
          role: 'admin',
          title: SECTOR_STAFF_TITLES[chosenSector] || 'İşletme Sahibi',
          color: newClinic.theme_color || '#059669',
          email: cleanEmail,
          phone: newClinic.phone || null,
          is_active: true
        }])
        .select()
        .single();
      if (st?.id) ownerStaffId = st.id;

      if (isPitch) {
        await supabase.from('staff').insert([{
          clinic_id: newClinic.id,
          full_name: 'Saha 2 (Kapalı Arena)',
          role: 'therapist',
          title: 'Halı Saha',
          color: '#2563eb',
          is_active: true
        }]);
      }
    } catch {}

    try {
      await seedSectorServicesForClinic(newClinic.id, chosenSector, ownerStaffId);
    } catch {}

    await supabase.from('demo_requests').insert([{
      full_name: String(owner_name).trim(),
      clinic_name: String(clinic_name).trim(),
      phone: newClinic.phone || '',
      email: cleanEmail,
      city: city || 'İstanbul',
      plan: '14-gun-deneme',
      status: 'onaylandi',
      notes: `[SELF-SERVE ANINDA KAYIT • ${chosenSector}]`
    }]).then(() => {}, () => {});

    try {
      await auth.upsertCredential(supabase, { clinicId: newClinic.id, email: cleanEmail, password });
    } catch (credErr) {
      await supabase.from('clinics').delete().eq('id', newClinic.id);
      throw credErr;
    }

    const { data: refreshedClinic } = await supabase
      .from('clinics')
      .select('*')
      .eq('id', newClinic.id)
      .single();

    res.status(201).json({ success: true, ...auth.buildSession({ clinic: refreshedClinic || newClinic, staff: null }) });
  } catch (err) {
    sendError(res, err);
  }
});

// Tüm aktif klinikleri listele (İl/İlçe filtresi ile arama)
app.get('/api/clinics', async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const { city, district } = req.query;
  try {
    let query = supabase
      .from('clinics')
      .select('id, name, slug, owner_name, phone, address, city, district, logo_url, theme_color, status')
      .eq('status', 'aktif')
      .order('name', { ascending: true });

    if (city) query = query.ilike('city', `%${city}%`);
    if (district) query = query.ilike('district', `%${district}%`);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// Slug'a göre klinik bilgisi çek
app.get('/api/clinics/by-slug/:slug', async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  try {
    const { data: clinic, error } = await supabase
      .from('clinics')
      .select('id, name, slug, owner_name, phone, address, city, district, logo_url, theme_color, work_start_time, work_end_time, working_days, status')
      .eq('slug', req.params.slug)
      .maybeSingle();

    if (error || !clinic) return res.status(404).json({ error: "Klinik bulunamadı." });
    res.json(auth.safeClinic(clinic));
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
    res.json(data);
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
    res.json(data[0]);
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
  const clinicId = getClinicId(req);
  const { full_name, phone, email, age, gender, address, complaint, total_sessions, notes } = req.body;
  if (!full_name || !phone) return res.status(400).json({ error: "Ad Soyad ve Telefon zorunludur." });

  try {
    let { data, error } = await req.db.from('patients').insert([{
      full_name, phone, email, age, gender, address, complaint, total_sessions: total_sessions || 10, notes
    }]).select();
    if (error) throw error;
    if (clinicId && data?.[0]?.id) {
      try {
        const { data: cl } = await req.db.from('clinics').select('working_schedule').eq('id', clinicId).maybeSingle();
        const ws = cl?.working_schedule && typeof cl.working_schedule === 'object' ? cl.working_schedule : {};
        const pIds = Array.from(new Set([...(Array.isArray(ws.tenant_patient_ids) ? ws.tenant_patient_ids : []), data[0].id]));
        await req.db.from('clinics').update({ working_schedule: { ...ws, tenant_patient_ids: pIds } }).eq('id', clinicId);
      } catch {}
    }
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
    res.json(data[0]);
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
  if (!name || !price) return res.status(400).json({ error: "Ad ve Fiyat zorunludur." });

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
    res.json(data[0]);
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
    res.json(data[0]);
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
app.post('/api/whatsapp/send-template', requireAuth, async (req, res) => {
  const clinic_id = getClinicId(req);
  const { to_phone, type, patient_name, date, time, therapist_name, treatment_name } = req.body;
  if (!to_phone) return res.status(400).json({ error: "Telefon numarası zorunludur." });

  try {
    // 1. Kliniğin WhatsApp ayarlarını kontrol et
    let clinicConfig = null;
    if (clinic_id) {
      const { data: cl } = await req.db.from('clinics').select('name, working_days, working_schedule, whatsapp_api_key, whatsapp_phone_id, auto_whatsapp_enabled').eq('id', clinic_id).maybeSingle();
      clinicConfig = cl;
    }

    const { renderMessage } = await import('./lib/messageUtils.mjs');
    const messageText = renderMessage(type, {
      ad: patient_name, tarih: date, saat: time, hizmet: treatment_name, personel: therapist_name, isletme: clinicConfig?.name
    }, clinicSettings(clinicConfig).message_templates);

    // 2. Eğer WhatsApp Cloud API Key tanımlıysa doğrudan Meta Graph API'ye POST et
    if (clinicConfig?.auto_whatsapp_enabled && clinicConfig?.whatsapp_api_key && clinicConfig?.whatsapp_phone_id) {
      const cleanedPhone = to_phone.replace(/\D/g, '');
      const fullPhone = cleanedPhone.startsWith('90') ? cleanedPhone : `90${cleanedPhone.replace(/^0/, '')}`;

      await axios.post(
        `https://graph.facebook.com/v18.0/${clinicConfig.whatsapp_phone_id}/messages`,
        {
          messaging_product: "whatsapp",
          to: fullPhone,
          type: "text",
          text: { body: messageText }
        },
        {
          headers: {
            Authorization: `Bearer ${clinicConfig.whatsapp_api_key}`,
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
    console.error("WhatsApp gönderme hatası:", err.response?.data || err.message);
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
    return res.status(401).json({ error: "Geçersiz Superadmin e-posta veya şifre." });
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
      { data: payments },
      { data: demoRequests }
    ] = await Promise.all([
      supabase.from('clinics').select('id, status, plan, created_at, working_schedule, working_days'),
      supabase.from('staff').select('*', { count: 'exact', head: true }),
      supabase.from('patients').select('*', { count: 'exact', head: true }),
      supabase.from('sessions').select('*', { count: 'exact', head: true }),
      supabase.from('payments').select('amount'),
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

    const totalPlatformTurnover = payments?.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0) || 0;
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
  const targetSector = DEFAULT_SECTOR_SERVICES[sectorType] ? sectorType : 'fizyoterapi';
  const services = DEFAULT_SECTOR_SERVICES[targetSector];
  const rows = services.map(s => ({
    clinic_id: clinicId,
    name: s.name,
    price: s.price,
    duration_minutes: s.duration_minutes,
    ...(ownerStaffId ? { assigned_staff_ids: [ownerStaffId] } : {})
  }));

  let { data, error } = await supabase.from('treatments').insert(rows).select();
  if (error && error.message?.includes('assigned_staff_ids')) {
    const cleanRows = services.map(s => ({
      clinic_id: clinicId,
      name: s.name,
      price: s.price,
      duration_minutes: s.duration_minutes
    }));
    const retry = await supabase.from('treatments').insert(cleanRows).select();
    data = retry.data;
    error = retry.error;
  }
  if (error) throw error;

  const insertedIds = (data || []).map(t => t.id);
  if (insertedIds.length > 0) {
    const { data: cl } = await supabase.from('clinics').select('working_schedule, working_days').eq('id', clinicId).maybeSingle();
    const ws = clinicSettings(cl);
    const mergedIds = Array.from(new Set([...(Array.isArray(ws.tenant_treatment_ids) ? ws.tenant_treatment_ids : []), ...insertedIds]));
    const updatedWs = { ...ws, sector_type: targetSector, tenant_treatment_ids: mergedIds };
    await supabase.from('clinics').update({ working_schedule: updatedWs, working_days: updatedWs }).eq('id', clinicId);
  }
  return data || [];
}

// 5. Yeni Klinik Oluştur (Sektör ve Otomatik Hizmet Seeding Destekli)
app.post('/api/superadmin/clinics', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  const {
    name,
    slug,
    owner_name,
    phone,
    email,
    password,
    status = 'aktif',
    plan = 'standart',
    city = 'İstanbul',
    district = 'Kadıköy',
    theme_color = '#059669',
    sector_type = 'fizyoterapi',
    modules,
    seed_services = true
  } = req.body;

  if (!name || !owner_name || !email || !password) {
    return res.status(400).json({ error: "İşletme adı, yetkili adı, e-posta ve şifre zorunludur." });
  }
  if (!VALID_SECTORS.includes(sector_type)) return res.status(400).json({ error: "Geçersiz sektör türü." });
  const newPwErr = auth.validatePassword(password);
  if (newPwErr) return res.status(400).json({ error: newPwErr });
  const { data: credClash } = await supabase.from('app_credentials').select('id').ilike('email', email.trim()).maybeSingle();
  if (credClash) return res.status(409).json({ error: "Bu e-posta adresi başka bir hesapta kullanılıyor." });

  const generatedSlug = slug || name.toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);

  try {
    const working_schedule = {
      sector_type,
      active_days: sector_type === 'hali_saha' || sector_type === 'kort'
        ? ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']
        : ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
      break_enabled: !RESOURCE_SECTORS[sector_type],
      session_locations: ['klinik'],
      // Yalnızca true/false değerler alınır; bilinmeyen anahtarları arayüz yok sayar
      ...(isPlainObject(modules)
        ? { modules: Object.fromEntries(Object.entries(modules).filter(([, on]) => typeof on === 'boolean')) }
        : {})
    };

    const { data: clinic, error } = await supabase
      .from('clinics')
      .insert([{
        name,
        slug: generatedSlug,
        owner_name,
        phone: phone || '',
        email: email.trim().toLowerCase(),
        password: '[tasindi]',
        status,
        plan,
        city,
        district,
        theme_color,
        working_days: working_schedule,
        working_schedule
      }])
      .select()
      .single();

    if (error) throw error;

    try {
      await auth.upsertCredential(supabase, { clinicId: clinic.id, email, password });
    } catch (credErr) {
      await supabase.from('clinics').delete().eq('id', clinic.id);
      throw credErr;
    }

    // Otomatik ilk personel (Klinik Sahibi) oluştur
    const ownerTitle = SECTOR_STAFF_TITLES[sector_type] || 'Klinik Sahibi';
    let ownerStaffId = null;
    try {
      const { data: st } = await supabase.from('staff').insert([{
        clinic_id: clinic.id,
        full_name: RESOURCE_SECTORS[sector_type] || owner_name,
        role: 'admin',
        title: ownerTitle,
        color: theme_color,
        email: email.trim().toLowerCase(),
        phone: phone || ''
      }]).select().single();
      if (st?.id) ownerStaffId = st.id;
    } catch {}

    // Sektöre özel varsayılan başlangıç hizmetlerini ekle
    if (seed_services && DEFAULT_SECTOR_SERVICES[sector_type]) {
      await seedSectorServicesForClinic(clinic.id, sector_type, ownerStaffId).catch(() => {});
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
    const { data, error } = await supabase
      .from('clinics')
      .update({ status })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(data);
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
    const { data, error } = await supabase
      .from('clinics')
      .update({ plan })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(data);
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
    res.json({ message: "Şifre başarıyla güncellendi.", clinic: data });
  } catch (err) {
    sendError(res, err);
  }
});

// 9. Klinik Sil (Tüm bağlı veriler cascade silinir)
app.delete('/api/superadmin/clinics/:id', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });

  try {
    const { error } = await supabase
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

    const { data, error } = await supabase
      .from('clinics')
      .update({ working_schedule: updatedSchedule, working_days: updatedSchedule })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ success: true, message: "Klinik sektörü güncellendi.", clinic: data });
  } catch (err) {
    sendError(res, err);
  }
});

// 9c. Kliniğe Sektör Hizmetlerini Tek Tıkla Yükle (Seed)
app.post('/api/superadmin/clinics/:id/seed-services', verifySuperAdmin, async (req, res) => {
  if (!supabase) return res.status(500).json({ error: "Supabase yapılandırılmamış." });
  const clinicId = req.params.id;
  const { sector_type, clear_existing = false } = req.body;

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

    const clinicEmail = (demo.email || `klinik_${Date.now()}@fizyotim.com`).trim().toLowerCase();
    const cleanName = demo.clinic_name || `${demo.full_name} Kliniği`;
    const generatedSlug = cleanName.toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') + '-' + Math.floor(100 + Math.random() * 900);
    const tempPassword = crypto.randomBytes(9).toString('base64url'); // 12 karakter, tahmin edilemez
    const { data: convClash } = await supabase.from('app_credentials').select('id').ilike('email', clinicEmail).maybeSingle();
    if (convClash) return res.status(409).json({ error: "Bu e-posta adresiyle açılmış bir hesap zaten var." });

    const { sector_type } = req.body;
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

    const working_schedule = {
      sector_type: chosenSector,
      active_days: ['Pzt', 'Sal', 'Çar', 'Per', 'Cum'],
      session_locations: ['klinik', 'online']
    };

    const { data: newClinic, error: clinicErr } = await supabase
      .from('clinics')
      .insert([{
        name: cleanName,
        slug: generatedSlug,
        owner_name: demo.full_name,
        phone: demo.phone,
        email: clinicEmail,
        password: '[tasindi]',
        status: 'deneme',
        plan: demo.plan === 'yillik-kampanya' ? 'premium' : (demo.plan === 'ozel-teklif' ? 'kurumsal' : 'standart'),
        city: demo.city || 'İstanbul',
        district: 'Merkez',
        theme_color: '#059669',
        working_days: working_schedule,
        working_schedule
      }])
      .select()
      .single();

    if (clinicErr) throw clinicErr;

    try {
      await auth.upsertCredential(supabase, { clinicId: newClinic.id, email: clinicEmail, password: tempPassword });
    } catch (credErr) {
      await supabase.from('clinics').delete().eq('id', newClinic.id);
      throw credErr;
    }

    // Personel ekle
    const staffTitle = SECTOR_STAFF_TITLES[chosenSector] || 'Klinik Sahibi';
    await supabase.from('staff').insert([{
      clinic_id: newClinic.id,
      full_name: demo.full_name,
      role: 'admin',
      title: staffTitle,
      color: '#059669',
      email: clinicEmail,
      phone: demo.phone
    }]).then(() => {}, () => {});

    // Sektöre özel varsayılan başlangıç hizmetlerini ekle
    if (DEFAULT_SECTOR_SERVICES[chosenSector]) {
      await seedSectorServicesForClinic(newClinic.id, chosenSector).catch(() => {});
    }

    // Demo talebini onaylandı olarak işaretle
    await supabase
      .from('demo_requests')
      .update({ status: 'onaylandi', notes: `Klinik açıldı: ${cleanName} (Giriş: ${clinicEmail})` })
      .eq('id', req.params.id);

    res.json({
      success: true,
      message: "Demo başvurusu başarıyla kliniğe dönüştürüldü!",
      clinic: auth.safeClinic(newClinic),
      credentials: {
        email: clinicEmail,
        password: tempPassword,
        portal_url: `https://fizyotim.com/k/${generatedSlug}`
      }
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
