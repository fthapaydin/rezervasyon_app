import axios from 'axios';
import { API_URL } from './api';
import { getAccessToken, setAccessToken, clearAccessToken } from './supabase';

// Backend'e giden tüm axios isteklerine oturum token'ı eklenir
axios.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token && String(config.url || '').startsWith(API_URL) && !config.headers?.Authorization) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let onExpired = null;
/** Oturum düştüğünde (401) çağrılacak işlev: App bunu çıkışa bağlar. */
export function setSessionExpiredHandler(fn) {
  onExpired = fn;
}

axios.interceptors.response.use(
  (res) => res,
  (err) => {
    const url = String(err.config?.url || '');
    const isAuthCall = url.includes('/auth/login') || url.includes('/auth/clinic-login') || url.includes('/superadmin/');
    if (err.response?.status === 401 && !isAuthCall && url.startsWith(API_URL)) {
      onExpired?.();
    }
    return Promise.reject(err);
  }
);

/** Backend giriş yanıtını ({ token, expires_at, clinic, user }) tarayıcıya kaydeder. */
export function storeSession({ token, expires_at, clinic, user }) {
  setAccessToken(token, expires_at);
  localStorage.setItem('fizyo_clinic', JSON.stringify(clinic));
  localStorage.setItem('fizyo_active_user', JSON.stringify(user));
}

export function clearSession() {
  clearAccessToken();
  localStorage.removeItem('fizyo_clinic');
  localStorage.removeItem('fizyo_active_user');
}

export async function loginWithPassword(email, password) {
  try {
    const res = await axios.post(`${API_URL}/auth/login`, { email: String(email || '').trim(), password });
    storeSession(res.data);
    return res.data;
  } catch (err) {
    throw new Error(err.response?.data?.error || 'Sunucuya ulaşılamadı. Lütfen internet bağlantınızı kontrol edin.');
  }
}

/** Kayıtlı token ile güncel klinik ve kullanıcı bilgisini sunucudan alır (yetkiler localStorage'dan değil, sunucudan). */
export async function refreshSession() {
  if (!getAccessToken()) return null;
  const res = await axios.get(`${API_URL}/auth/me`);
  storeSession(res.data);
  return res.data;
}

export function hasValidToken() {
  return Boolean(getAccessToken());
}
