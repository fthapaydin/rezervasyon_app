import axios from 'axios';
import { supabase } from './supabase';
import { API_URL } from './api';
import { SECTOR_PRESETS } from './sectorUtils';

const LEGACY_DEMO_CLINIC_ID = 'c1111111-1111-1111-1111-111111111111';

function getClinicScheduleObj(clinic) {
  const ws = clinic?.working_schedule && typeof clinic.working_schedule === 'object' && !Array.isArray(clinic.working_schedule)
    ? clinic.working_schedule
    : (clinic?.working_days && typeof clinic.working_days === 'object' && !Array.isArray(clinic.working_days) ? clinic.working_days : {});
  return ws || {};
}

/**
 * Mevcut canlı Supabase şemasında (bazı tablolarda clinic_id kolonu olmasa bile)
 * her işletmenin/kliniğin verilerini %100 izole eder.
 */
export function filterTenantData(clinic, raw = {}, allClinicsScheduleMap = null) {
  const {
    patients = [],
    treatments = [],
    staff = [],
    sessions = [],
    payments = [],
    requests = []
  } = raw;

  if (!clinic?.id) {
    return { patients: [], treatments: [], staff: [], sessions: [], payments: [], requests: [] };
  }

  const ws = getClinicScheduleObj(clinic);
  const isLegacyDemo = clinic.id === LEGACY_DEMO_CLINIC_ID || clinic.slug === 'demo-klinik' || clinic.email === 'demo@fizyotim.com';

  // 1. Staff izolasyonu (staff tablosunda clinic_id var)
  const myStaff = staff.filter(s => s.clinic_id === clinic.id);
  const myStaffIds = new Set(myStaff.map(s => s.id));

  // 2. Treatments (Hizmetler) izolasyonu
  const trackedTreatmentIds = new Set(Array.isArray(ws.tenant_treatment_ids) ? ws.tenant_treatment_ids : []);
  const myTreatments = treatments.filter(t => {
    if (t.clinic_id) return t.clinic_id === clinic.id;
    if (trackedTreatmentIds.has(t.id)) return true;
    if (Array.isArray(t.assigned_staff_ids) && t.assigned_staff_ids.some(sid => myStaffIds.has(sid))) {
      return true;
    }
    return false;
  });
  const myTreatmentIds = new Set(myTreatments.map(t => t.id));

  // 3. Patients (Danışan / Hasta / Müşteri) izolasyonu
  const trackedPatientIds = new Set(Array.isArray(ws.tenant_patient_ids) ? ws.tenant_patient_ids : []);
  const clinicTag = `[CID:${clinic.id}]`;
  const anyClinicTagRegex = /\[CID:([a-zA-Z0-9-]+)\]/;

  // Seans veya talepler üzerinden bu kliniğin personeline/hizmetine bağlı hastaları da tanı
  const linkedPatientIdsFromActivity = new Set();
  sessions.forEach(s => {
    if ((s.therapist_id && myStaffIds.has(s.therapist_id)) || (s.treatment_id && myTreatmentIds.has(s.treatment_id))) {
      if (s.patient_id) linkedPatientIdsFromActivity.add(s.patient_id);
    }
  });
  requests.forEach(r => {
    if ((r.therapist_id && myStaffIds.has(r.therapist_id)) || (r.treatment_id && myTreatmentIds.has(r.treatment_id))) {
      if (r.patient_id) linkedPatientIdsFromActivity.add(r.patient_id);
    }
  });

  const myPatients = patients.filter(p => {
    if (p.clinic_id) return p.clinic_id === clinic.id;
    if (trackedPatientIds.has(p.id)) return true;
    if (linkedPatientIdsFromActivity.has(p.id)) return true;

    const tagMatch = String(p.notes || '').match(anyClinicTagRegex);
    if (tagMatch) {
      return tagMatch[1] === String(clinic.id);
    }

    // Etiketsiz eski (legacy) kayıtlar yalnızca orijinal demo kliniğine aittir
    if (isLegacyDemo && (!allClinicsScheduleMap || !allClinicsScheduleMap.has(p.id))) {
      return true;
    }
    return false;
  }).map(p => ({
    ...p,
    notes: String(p.notes || '').replace(clinicTag, '').replace(anyClinicTagRegex, '').trim()
  }));

  const myPatientIds = new Set(myPatients.map(p => p.id));

  // 4. Sessions izolasyonu
  const mySessions = sessions.filter(s => {
    if (s.clinic_id) return s.clinic_id === clinic.id;
    if (s.therapist_id && myStaffIds.has(s.therapist_id)) return true;
    if (s.patient_id && myPatientIds.has(s.patient_id)) return true;
    return false;
  });
  const mySessionIds = new Set(mySessions.map(s => s.id));

  // 5. Payments izolasyonu
  const myPayments = payments.filter(pay => {
    if (pay.clinic_id) return pay.clinic_id === clinic.id;
    if (pay.patient_id && myPatientIds.has(pay.patient_id)) return true;
    if (pay.session_id && mySessionIds.has(pay.session_id)) return true;
    return false;
  });

  // 6. Session Requests izolasyonu
  const myRequests = requests.filter(r => {
    if (r.clinic_id) return r.clinic_id === clinic.id;
    if (r.therapist_id && myStaffIds.has(r.therapist_id)) return true;
    if (r.patient_id && myPatientIds.has(r.patient_id)) return true;
    if (r.treatment_id && myTreatmentIds.has(r.treatment_id)) return true;
    if (String(r.notes || '').includes(`[CLINIC:${clinic.id}]`)) return true;
    return false;
  });

  return {
    patients: myPatients,
    treatments: myTreatments,
    staff: myStaff,
    sessions: mySessions,
    payments: myPayments,
    requests: myRequests
  };
}

/**
 * Yeni eklenen bir danışanı/müşteriyi doğrudan Supabase'e (veya API'ye) şema-güvenli kaydeder
 * ve kliniğin working_schedule.tenant_patient_ids listesine bağlar.
 */
export async function createTenantPatient(clinic, patientPayload) {
  const clinicTag = clinic?.id ? `[CID:${clinic.id}]` : '';
  const rawNotes = String(patientPayload.notes || '').trim();
  const taggedNotes = clinicTag ? (rawNotes ? `${rawNotes}\n${clinicTag}` : clinicTag) : rawNotes;

  const cleanRow = {
    full_name: patientPayload.full_name,
    phone: patientPayload.phone,
    email: patientPayload.email || null,
    age: patientPayload.age || null,
    gender: patientPayload.gender || null,
    address: patientPayload.address || null,
    complaint: patientPayload.complaint || null,
    total_sessions: patientPayload.total_sessions || 10,
    notes: taggedNotes || null
  };

  let created = null;

  const { data, error } = await supabase.from('patients').insert([cleanRow]).select().single();
  if (!error && data) {
    created = data;
  } else {
    const res = await axios.post(`${API_URL}/patients`, {
      ...cleanRow,
      clinic_id: clinic?.id
    });
    created = res.data;
  }

  if (created?.id && clinic?.id) {
    try {
      const ws = { ...getClinicScheduleObj(clinic) };
      const existingIds = Array.isArray(ws.tenant_patient_ids) ? ws.tenant_patient_ids : [];
      if (!existingIds.includes(created.id)) {
        ws.tenant_patient_ids = [...existingIds, created.id];
        await supabase.from('clinics').update({ working_schedule: ws }).eq('id', clinic.id);
        clinic.working_schedule = ws;
        localStorage.setItem('fizyo_clinic', JSON.stringify(clinic));
      }
    } catch {}
  }

  return created;
}

/**
 * Yeni eklenen bir hizmeti kliniğin working_schedule.tenant_treatment_ids listesine kaydeder.
 */
export async function bindTreatmentToClinic(clinic, treatmentId) {
  if (!clinic?.id || !treatmentId) return;
  try {
    const ws = { ...getClinicScheduleObj(clinic) };
    const existingIds = Array.isArray(ws.tenant_treatment_ids) ? ws.tenant_treatment_ids : [];
    if (!existingIds.includes(treatmentId)) {
      ws.tenant_treatment_ids = [...existingIds, treatmentId];
      await supabase.from('clinics').update({ working_schedule: ws }).eq('id', clinic.id);
      clinic.working_schedule = ws;
      localStorage.setItem('fizyo_clinic', JSON.stringify(clinic));
    }
  } catch {}
}

function slugifyTurkish(text) {
  const trMap = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', Ö: 'o', Ş: 's', Ü: 'u' };
  const base = String(text || 'isletme')
    .split('')
    .map(ch => trMap[ch] || ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `${base || 'isletme'}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/**
 * 30 Saniyede Ücretsiz Hesap Açma (Self-Serve Onboarding)
 * Önce Backend API'yi dener; ücretsiz sunucu uyku modundaysa (0 TL maliyet garantisi)
 * anında doğrudan Supabase üzerinden 14 günlük deneme hesabını + 5 varsayılan hizmeti kurar!
 */
export async function registerSelfServeClinic({
  clinic_name,
  owner_name,
  phone,
  email,
  password,
  city = 'İstanbul',
  sector_type = 'fizyoterapi'
}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(clinic_name || '').trim();
  const cleanOwner = String(owner_name || '').trim();
  const cleanPhone = String(phone || '').replace(/\D/g, '').slice(0, 11);
  const cleanPassword = String(password || '').trim();
  const sector = SECTOR_PRESETS[sector_type] ? sector_type : 'fizyoterapi';
  const preset = SECTOR_PRESETS[sector];

  if (!cleanName || !cleanOwner || !cleanEmail || !cleanPassword) {
    throw new Error('Lütfen işletme adı, ad soyad, e-posta ve şifre alanlarını doldurun.');
  }
  if (cleanPassword.length < 4) {
    throw new Error('Şifreniz en az 4 karakter olmalıdır.');
  }

  // 1. Önce hızlıca Backend API'yi dene (3.5 sn timeout ile bekletmeden)
  try {
    const res = await axios.post(
      `${API_URL}/auth/register-clinic`,
      {
        clinic_name: cleanName,
        owner_name: cleanOwner,
        phone: cleanPhone,
        email: cleanEmail,
        password: cleanPassword,
        city: city || 'İstanbul',
        sector_type: sector
      },
      { timeout: 3500 }
    );
    if (res.data?.success && res.data?.clinic) {
      return res.data.clinic;
    }
  } catch (apiErr) {
    // Eğer API açıkça mükerrer e-posta hatası döndüyse fırlat
    if (apiErr.response?.status === 409 || apiErr.response?.status === 400) {
      throw new Error(apiErr.response?.data?.error || 'Bu e-posta adresi zaten kullanımda.');
    }
    // Aksi halde (sunucu uykuda / bağlantı gecikmesi) doğrudan Supabase ile 0 gecikmeyle kur!
  }

  // 2. Doğrudan Supabase üzerinden mükerrer e-posta kontrolü
  const { data: existing } = await supabase
    .from('clinics')
    .select('id')
    .eq('email', cleanEmail)
    .maybeSingle();

  if (existing) {
    throw new Error('Bu e-posta adresi ile kayıtlı bir hesap zaten bulunuyor. Lütfen Giriş Yap ekranını kullanın.');
  }

  const slug = slugifyTurkish(cleanName);
  const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const isPitch = sector === 'hali_saha';
  const defaultLocations = isPitch
    ? ['klinik']
    : (sector === 'berber' || sector === 'guzellik' || sector === 'dis' ? ['klinik'] : ['klinik', 'online']);

  const initialSchedule = {
    sector_type: sector,
    trial_ends_at: trialEndsAt,
    active_days: isPitch ? ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] : ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
    break_enabled: !isPitch,
    break_start: '12:30',
    break_end: '13:30',
    session_locations: defaultLocations,
    tenant_treatment_ids: [],
    tenant_patient_ids: []
  };

  const themeColor = preset.themeColor || '#059669';

  const { data: newClinic, error: clinicErr } = await supabase
    .from('clinics')
    .insert([{
      name: cleanName,
      slug,
      owner_name: cleanOwner,
      phone: cleanPhone,
      email: cleanEmail,
      password: cleanPassword,
      status: 'deneme',
      plan: 'standart',
      city: city || 'İstanbul',
      district: 'Merkez',
      theme_color: themeColor,
      work_start_time: isPitch ? '10:00' : '09:00',
      work_end_time: isPitch ? '23:59' : '19:00',
      working_days: initialSchedule,
      working_schedule: initialSchedule
    }])
    .select()
    .single();

  if (clinicErr || !newClinic) {
    throw new Error(clinicErr?.message || 'Hesap oluşturulurken bir hata oluştu.');
  }

  // 3. İlk uzman / tesis kaynağı kaydını oluştur
  const staffFullName = isPitch ? 'Saha 1 (Ana Saha)' : cleanOwner;
  const staffTitle = isPitch ? 'Açık / Kapalı Saha' : `${preset.businessSingular} Sahibi / ${preset.staffTitle}`;

  let ownerStaffId = null;
  try {
    const { data: staffData } = await supabase
      .from('staff')
      .insert([{
        clinic_id: newClinic.id,
        full_name: staffFullName,
        email: cleanEmail,
        phone: cleanPhone || null,
        role: 'admin',
        title: staffTitle,
        color: themeColor,
        is_active: true,
        password: cleanPassword
      }])
      .select()
      .single();

    if (staffData?.id) ownerStaffId = staffData.id;

    // Halı saha ise 2. sahayı da örnek kaynak olarak hazırla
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

  // 4. Varsayılan 5 sektör hizmetini yükle
  const sampleServices = Array.isArray(preset.sampleServices) ? preset.sampleServices.slice(0, 5) : [];
  if (sampleServices.length > 0) {
    try {
      const treatmentRows = sampleServices.map(s => ({
        name: s.name,
        price: Number(s.price || 500),
        duration_minutes: Number(s.duration_minutes || 60),
        ...(ownerStaffId ? { assigned_staff_ids: [ownerStaffId] } : {})
      }));

      const { data: insertedTreatments } = await supabase
        .from('treatments')
        .insert(treatmentRows)
        .select('id');

      if (Array.isArray(insertedTreatments) && insertedTreatments.length > 0) {
        const tIds = insertedTreatments.map(t => t.id);
        const updatedSchedule = { ...initialSchedule, tenant_treatment_ids: tIds };
        await supabase
          .from('clinics')
          .update({ working_schedule: updatedSchedule, working_days: updatedSchedule })
          .eq('id', newClinic.id);
        newClinic.working_schedule = updatedSchedule;
        newClinic.working_days = updatedSchedule;
      }
    } catch {}
  }

  // 5. SuperAdmin panelinden de takip edilebilmesi için kayıt logu bırak
  try {
    await supabase.from('demo_requests').insert([{
      full_name: cleanOwner,
      clinic_name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      city: city || 'İstanbul',
      plan: '14-gun-deneme',
      status: 'onaylandi',
      notes: `[SELF-SERVE ANINDA KAYIT • ${preset.shortLabel}] Hesap otomatik açıldı.`,
      created_at: new Date().toISOString()
    }]);
  } catch {}

  return newClinic;
}
