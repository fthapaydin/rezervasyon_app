// OTOMATİK KOPYA — kaynak: rezervasyon_app/shared/scheduleUtils.js. Burada düzenlemeyin.
import { getClinicSettings } from './sectorUtils.js';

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
  '19:00', '20:00', '21:00', '22:00'
];

export function getClinicSchedule(clinic) {
  const settings = getClinicSettings(clinic);
  const activeDays = Array.isArray(settings.active_days) ? settings.active_days : null;
  const breakEnabled = typeof settings.break_enabled === 'boolean' ? settings.break_enabled : !settings.days;
  const base = {
    break_enabled: breakEnabled,
    break_start: settings.break_start || '12:00',
    break_end: settings.break_end || '13:00'
  };

  if (settings.days) {
    return {
      ...base,
      active_days: activeDays || Object.keys(settings.days).filter(k => settings.days[k]?.active),
      days: settings.days
    };
  }

  // Gün gün saat girilmemiş: işletmenin genel açılış/kapanış saatleri her açık güne uygulanır.
  // Hiç ayarı olmayan eski kayıtlarda cumartesi yarım gün sayılır.
  const isLegacy = !settings.sector_type;
  const open = activeDays || ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  const start = clinic?.work_start_time || '08:00';
  const end = clinic?.work_end_time || '20:00';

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

// Belirli bir gün ve saat mola aralığına denk geliyor mu?
export function isBreakSlot(hour, schedule) {
  if (!schedule || !schedule.break_enabled) return false;
  const h = hour.substring(0, 5);
  const bs = (schedule.break_start || '12:00').substring(0, 5);
  const be = (schedule.break_end || '13:00').substring(0, 5);
  return h >= bs && h < be;
}

// Belirli bir gün ve saatte klinik açık mı?
export function isDayWorkingHour(dayKey, hour, schedule) {
  if (!schedule) return true;
  const dayConf = schedule.days?.[dayKey];
  if (!dayConf || !dayConf.active) return false;
  
  const h = hour.substring(0, 5);
  const start = (dayConf.start || '08:00').substring(0, 5);
  const end = (dayConf.end || '20:00').substring(0, 5);
  return h >= start && h <= end;
}

// Kliniğin çalışma saatlerine göre dinamik saat listesi üretici
export function getDynamicHours(clinicSchedule) {
  let minHour = 8;
  let maxHour = 20;
  if (clinicSchedule?.days) {
    Object.values(clinicSchedule.days).forEach(conf => {
      if (conf?.active) {
        const s = parseInt(conf.start?.split(':')[0], 10);
        const e = parseInt(conf.end?.split(':')[0], 10);
        if (!isNaN(s) && s < minHour) minHour = s;
        if (!isNaN(e) && e > maxHour) maxHour = e;
      }
    });
  }
  const res = [];
  for (let h = minHour; h <= maxHour; h++) {
    res.push(`${String(h).padStart(2, '0')}:00`);
  }
  return res.length > 0 ? res : TIME_OPTIONS;
}
