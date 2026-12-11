import { createClient } from '@supabase/supabase-js';

// Anahtarlar yalnızca ortam değişkenlerinden okunur (.env.local veya hosting paneli).
// Koda gömülü yedek anahtar BİLEREK yok: bundle'a sızmasın, rotasyon tek yerden yapılsın.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error('VITE_SUPABASE_URL ve VITE_SUPABASE_ANON_KEY tanımlı değil. .env.example dosyasını .env.local olarak kopyalayıp doldurun.');
}

// Oturum token'ı backend'in /auth/login yanıtından gelir (Supabase JWT secret ile imzalı).
// Veritabanı erişimi bu token'daki clinic_id / app_role claim'lerine göre RLS ile sınırlanır.
const TOKEN_KEY = 'fizyo_access_token';
const EXPIRES_KEY = 'fizyo_token_expires_at';

export function getAccessToken() {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const exp = Number(localStorage.getItem(EXPIRES_KEY) || 0);
    if (!token || (exp && exp <= Date.now())) return null;
    return token;
  } catch {
    return null;
  }
}

export function setAccessToken(token, expiresAt) {
  localStorage.setItem(TOKEN_KEY, token);
  if (expiresAt) localStorage.setItem(EXPIRES_KEY, String(expiresAt));
  supabase.realtime.setAuth(token);
}

export function clearAccessToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(EXPIRES_KEY);
  supabase.realtime.setAuth(null);
}

export const supabase = createClient(supabaseUrl, supabaseKey, {
  // Token yoksa supabase-js anon anahtarına düşer (RLS: yalnızca herkese açık RPC'ler)
  accessToken: async () => getAccessToken()
});
