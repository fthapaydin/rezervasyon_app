import axios from 'axios';
import { supabase } from './supabase';
import { API_URL } from './api';
import { storeSession } from './session';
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

  return created;
}

/**
 * Yeni eklenen bir hizmeti kliniğin working_schedule.tenant_treatment_ids listesine kaydeder.
 */
// Faz 1 sonrası hizmetin kliniği treatments.clinic_id ile (token'dan) belirlenir; liste tutmaya gerek yok.
export async function bindTreatmentToClinic() {}

/**
 * 30 saniyede ücretsiz hesap açma (self-serve). Yalnızca backend üzerinden;
 * başarılı olursa oturum tarayıcıya kaydedilir ve yeni klinik döner.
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
  const cleanPassword = String(password || '');
  const sector = SECTOR_PRESETS[sector_type] ? sector_type : 'fizyoterapi';

  if (!cleanName || !cleanOwner || !cleanEmail || !cleanPassword) {
    throw new Error('Lütfen işletme adı, ad soyad, e-posta ve şifre alanlarını doldurun.');
  }
  if (cleanPassword.length < 8) {
    throw new Error('Şifreniz en az 8 karakter olmalıdır.');
  }

  // Kayıt yalnızca backend üzerinden yapılır (şifre bcrypt ile saklanır, oturum token'ı döner).
  // Ücretsiz sunucu uykudaysa ilk istek uzun sürebilir; bu yüzden zaman aşımı geniş tutulur.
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
      { timeout: 60000 }
    );
    if (!res.data?.token || !res.data?.clinic) throw new Error('Beklenmeyen sunucu yanıtı.');
    storeSession(res.data);
    return res.data.clinic;
  } catch (apiErr) {
    throw new Error(apiErr.response?.data?.error || apiErr.message || 'Hesap oluşturulamadı. Lütfen tekrar deneyin.');
  }
}
