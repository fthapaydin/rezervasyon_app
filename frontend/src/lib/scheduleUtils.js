// OTOMATİK KOPYA — kaynak: rezervasyon_app/shared/scheduleUtils.js. Burada düzenlemeyin.
import { getClinicSettings, getSlotInterval } from './sectorUtils.js';
import { minutesToClock } from './conflictUtils.js';

export const ALL_DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

export const DAY_FULL_NAMES = {
  Pzt: 'Pazartesi',
  Sal: 'Salı',
  Çar: 'Çarşamba',
  Per: 'Perşembe',
  Cum: 'Cuma',
  Cmt: 'Cumartesi',
  Paz: 'Pazar'
};

export const TIME_OPTIONS = [
  '07:00', '08:00', '09:00', '10:00', '11:00', '12:00',
  '13:00', '14:00', '15:00', '16:00', '17:00', '18:00',
  '19:00', '20:00', '21:00', '22:00', '23:00'
];

// Kapanış gece yarısı olabilir (halı saha); 24:00 yalnızca bitiş saatidir
export const END_TIME_OPTIONS = [...TIME_OPTIONS, '24:00'];

// Eski kayıtlarda gece yarısı kapanışı 23:59 yazılı; 23:00-24:00 randevusu sığsın
const closingTime = (end) => (end === '23:59' ? '24:00' : end);

export function getClinicSchedule(clinic) {
  const settings = getClinicSettings(clinic);
  const activeDays = Array.isArray(settings.active_days) ? settings.active_days : null;
  const breakEnabled = typeof settings.break_enabled === 'boolean' ? settings.break_enabled : !settings.days;
  const base = {
    slot_interval: getSlotInterval(clinic),
    break_enabled: breakEnabled,
    break_start: settings.break_start || '12:00',
    break_end: settings.break_end || '13:00'
  };

  if (settings.days) {
    return {
      ...base,
      active_days: activeDays || Object.keys(settings.days).filter(k => settings.days[k]?.active),
      days: Object.fromEntries(Object.entries(settings.days).map(([k, d]) => [k, d && { ...d, end: closingTime(d.end) }]))
    };
  }

  // Gün gün saat girilmemiş: işletmenin genel açılış/kapanış saatleri her açık güne uygulanır.
  // Hiç ayarı olmayan eski kayıtlarda cumartesi yarım gün sayılır.
  const isLegacy = !settings.sector_type;
  const open = activeDays || ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  const start = clinic?.work_start_time || '08:00';
  const end = closingTime(clinic?.work_end_time) || '20:00';

  const days = {};
  ALL_DAYS.forEach(d => {
    const halfDay = isLegacy && d === 'Cmt';
    days[d] = {
      active: open.includes(d),
      start: halfDay ? '10:00' : start,
      end: halfDay ? '16:00' : end
    };
  });

  return { ...base, active_days: open, days };
}

const clockToMinutes = (clock) => {
  const [h, m] = String(clock || '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

// Verilen saat mola aralığına denk geliyor mu?
export function isBreakSlot(time, schedule) {
  if (!schedule?.break_enabled) return false;
  const t = clockToMinutes(time);
  return t >= clockToMinutes(schedule.break_start || '12:00') && t < clockToMinutes(schedule.break_end || '13:00');
}

// Belirli bir gün ve saatte işletme açık mı? (kapanış saatinde randevu başlamaz)
export function isDayWorkingHour(dayKey, time, schedule) {
  if (!schedule) return true;
  const day = schedule.days?.[dayKey];
  if (!day?.active) return false;
  const t = clockToMinutes(time);
  return t >= clockToMinutes(day.start || '08:00') && t < clockToMinutes(day.end || '20:00');
}

/** Hizmet, kapanıştan ve moladan önce bitiyor mu? (müşterinin randevu sitesinden aldığı saatler için) */
export function fitsWorkingHours(dayKey, time, duration, schedule) {
  if (!isDayWorkingHour(dayKey, time, schedule) || isBreakSlot(time, schedule)) return false;
  if (!schedule) return true;
  const start = clockToMinutes(time);
  const end = start + duration;
  if (end > clockToMinutes(schedule.days[dayKey].end || '20:00')) return false;
  const breakStart = clockToMinutes(schedule.break_start || '12:00');
  return !(schedule.break_enabled && start < breakStart && end > breakStart);
}

/** 'YYYY-MM-DD' → 'Pzt' … 'Paz' */
export const dayKeyOf = (date) => ALL_DAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7];

/** Saatin takvimde ait olduğu satır: 30 dakikalık aralıkta 14:45 → 14:30 */
export function slotRow(time, interval) {
  const t = clockToMinutes(time);
  return minutesToClock(t - (t % interval));
}

/** Takvim satırları: en erken açılıştan en geç kapanışa, işletmenin aralığıyla. interval verilirse o kullanılır. */
export function getTimeSlots(schedule, interval = schedule?.slot_interval || 60) {
  const open = Object.values(schedule?.days || {}).filter((d) => d?.active);
  const first = open.length ? Math.min(...open.map((d) => clockToMinutes(d.start || '08:00'))) : 8 * 60;
  const last = open.length ? Math.max(...open.map((d) => clockToMinutes(d.end || '20:00'))) : 20 * 60;
  const slots = [];
  // Satırlar saat başına hizalıdır; 09:30 açılan işletmede saat başı aralık 10:00'dan başlar
  for (let t = Math.ceil(first / interval) * interval; t < last; t += interval) slots.push(minutesToClock(t));
  return slots;
}
