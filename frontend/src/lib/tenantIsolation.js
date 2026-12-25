import axios from 'axios';
import { supabase } from './supabase';
import { API_URL } from './api';
import { storeSession } from './session';
import { SECTOR_PRESETS } from './sectorUtils';

// İşletmelerin verisini veritabanı ayırır (RLS, clinic_id). Eski kayıtların notlarında kalan
// "[CID:…]" etiketi yalnızca ekranda gizlenir.
export const cleanClientNotes = (notes) => String(notes || '').replace(/\[CID:[a-zA-Z0-9-]+\]/g, '').trim();

/** Yeni müşteri kaydı; işletmesi (clinic_id) giriş yapan kullanıcının oturumundan gelir. */
export async function createTenantPatient(patient) {
  const { data, error } = await supabase.from('patients').insert([{
    full_name: patient.full_name,
    phone: patient.phone,
    email: patient.email || null,
    age: patient.age || null,
    gender: patient.gender || null,
    address: patient.address || null,
    complaint: patient.complaint || null,
    total_sessions: patient.total_sessions || 10,
    notes: patient.notes?.trim() || null
  }]).select().single();
  if (error) throw error;
  return data;
}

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
