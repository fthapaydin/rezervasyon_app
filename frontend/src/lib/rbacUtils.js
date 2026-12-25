import { isModuleEnabled } from './sectorUtils.js';

export const DEFAULT_ADMIN_TABS = [
  'dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings'
];
export const DEFAULT_THERAPIST_TABS = ['sessions', 'patients', 'requests'];
export const DEFAULT_SECRETARY_TABS = ['sessions', 'requests', 'patients'];

/** Ekip ve ayarlar yalnızca sahip / yönetici rolünde açılır; veritabanı da başkasına yazdırmaz. */
export const MANAGER_ONLY_TABS = ['staff', 'settings'];

export function getDefaultTabsForRole(role) {
  if (role === 'admin') return [...DEFAULT_ADMIN_TABS];
  if (role === 'secretary') return [...DEFAULT_SECRETARY_TABS];
  return [...DEFAULT_THERAPIST_TABS];
}

/** Personelin açabildiği bölümler: staff.allowed_tabs, boşsa rolün varsayılanı. */
export function getStaffAllowedTabs(staffMember) {
  if (!staffMember || staffMember.role === 'admin') return DEFAULT_ADMIN_TABS;
  const own = Array.isArray(staffMember.allowed_tabs) && staffMember.allowed_tabs.length > 0
    ? staffMember.allowed_tabs
    : getDefaultTabsForRole(staffMember.role);
  return own.filter((t) => !MANAGER_ONLY_TABS.includes(t));
}

/**
 * Tutarlar gösterilsin mi? Ödeme bölümü açık ve kullanıcı ödemeleri okuyabiliyor olmalı.
 * Yetkisi olmayana veritabanı ödeme satırı döndürmez; tutar gösterilseydi herkes borçlu görünürdü.
 */
export function canSeeMoney(clinic, activeUser) {
  if (!isModuleEnabled(clinic, 'payments')) return false;
  if (!activeUser || activeUser.role === 'admin' || !Array.isArray(activeUser.allowed_tabs)) return true;
  return activeUser.allowed_tabs.some((t) => t === 'payments' || t === 'reports');
}

/** "Kendi takvimi" rolündeki personelin kimliği; başkasına randevu yazamaz (veritabanı da reddeder). Diğerlerinde null. */
export const ownCalendarId = (activeUser) => (activeUser?.role === 'therapist' && activeUser.staff_id) || null;

/** Bu kullanıcının randevu yazabileceği kişiler */
export function bookableStaff(staff, activeUser) {
  const own = ownCalendarId(activeUser);
  return own ? staff.filter((s) => s.id === own) : staff;
}

/** Hizmeti veren kişiler. Boş liste: herkes verebilir. */
export function getTreatmentAssignedStaff(treatment) {
  return Array.isArray(treatment?.assigned_staff_ids) ? treatment.assigned_staff_ids : [];
}
