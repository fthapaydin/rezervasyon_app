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

// Gece yarısını geçen kapanış: 16:00–02:00 yazılır, 02:00 ertesi günündür
export const OVERNIGHT_END_OPTIONS = ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00'];
const LATEST_OVERNIGHT = 6 * 60;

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

// Günün açılış ve kapanışı, o günün 00:00'ından itibaren dakika. Ertesi güne taşan kapanış 1440'ı geçer.
function openingRange(day) {
  const start = clockToMinutes(day.start || '08:00');
  const end = clockToMinutes(day.end || '20:00');
  return { start, end: end < start && end <= LATEST_OVERNIGHT ? end + 1440 : end };
}

/** Saatin içine düştüğü mesai: o günün kendisi ya da gece yarısını aşan bir önceki gün. Kapalıysa null. */
function openAt(dayKey, time, schedule) {
  const t = clockToMinutes(time);
  const previous = ALL_DAYS[(ALL_DAYS.indexOf(dayKey) + 6) % 7];
  for (const [key, at] of [[dayKey, t], [previous, t + 1440]]) {
    const day = schedule.days?.[key];
    if (!day?.active) continue;
    const range = openingRange(day);
    if (at >= range.start && at < range.end) return { at, end: range.end };
  }
  return null;
}

const openRanges = (days) => Object.values(days || {}).filter((d) => d?.active).map(openingRange);

/** Haftanın en erken açılışı ve en geç kapanışı ('14:00', '02:00') */
export function workingSpan(days) {
  const ranges = openRanges(days);
  if (!ranges.length) return { start: '08:00', end: '20:00' };
  const end = Math.max(...ranges.map((r) => r.end));
  return { start: minutesToClock(Math.min(...ranges.map((r) => r.start))), end: end === 1440 ? '24:00' : minutesToClock(end) };
}

// Verilen saat mola aralığına denk geliyor mu?
export function isBreakSlot(time, schedule) {
  if (!schedule?.break_enabled) return false;
  const t = clockToMinutes(time);
  return t >= clockToMinutes(schedule.break_start || '12:00') && t < clockToMinutes(schedule.break_end || '13:00');
}

// Belirli bir gün ve saatte işletme açık mı? (kapanış saatinde randevu başlamaz)
export function isDayWorkingHour(dayKey, time, schedule) {
  if (!schedule) return true;
  return openAt(dayKey, time, schedule) !== null;
}

/** Hizmet, kapanıştan ve moladan önce bitiyor mu? (müşterinin randevu sitesinden aldığı saatler için) */
export function fitsWorkingHours(dayKey, time, duration, schedule) {
  if (!isDayWorkingHour(dayKey, time, schedule) || isBreakSlot(time, schedule)) return false;
  if (!schedule) return true;
  const start = clockToMinutes(time);
  const end = start + duration;
  const open = openAt(dayKey, time, schedule);
  if (open.at + duration > open.end) return false;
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
  const open = openRanges(schedule?.days);
  const first = open.length ? Math.min(...open.map((r) => r.start)) : 8 * 60;
  const last = open.length ? Math.max(...open.map((r) => r.end)) : 20 * 60;
  const slots = [];
  // Önceki geceden taşan saatler (00:00, 01:00 …) günün en başındadır
  for (let t = 0; t < Math.min(last - 1440, first); t += interval) slots.push(minutesToClock(t));
  // Satırlar saat başına hizalıdır; 09:30 açılan işletmede saat başı aralık 10:00'dan başlar
  for (let t = Math.ceil(first / interval) * interval; t < Math.min(last, 1440); t += interval) slots.push(minutesToClock(t));
  return slots;
}
