// OTOMATİK KOPYA — kaynak: rezervasyon_app/shared/conflictUtils.js. Burada düzenlemeyin.
// Randevu çakışması: başlangıç saatine değil, randevunun kapladığı süreye bakılır.
// Aynı kural veritabanında da var: supabase/migrations/20261225_01_cakisma.sql. Biri değişirse diğeri de değişmeli.

export const DEFAULT_DURATION = 60;

/** Hizmetin süresi (dakika); hizmet silinmişse ya da süresi yoksa 60. */
export function treatmentDuration(treatmentId, treatments = []) {
  const minutes = Number(treatments.find((t) => t.id === treatmentId)?.duration_minutes);
  return minutes > 0 ? minutes : DEFAULT_DURATION;
}

// Gece yarısını aşan randevular da karşılaştırılabilsin diye saat, günle birlikte dakikaya çevrilir
function toMinutes(date, time) {
  const [y, m, d] = String(date || '').slice(0, 10).split('-').map(Number);
  const [h, min] = String(time || '').split(':').map(Number);
  return Date.UTC(y, m - 1, d) / 60000 + (h || 0) * 60 + (min || 0);
}

/** Randevu ya da talebin kapladığı aralık: { start, end } (dakika) */
export function slotRange(row, treatments = []) {
  const start = toMinutes(row.session_date || row.requested_date, row.session_time || row.requested_time);
  return { start, end: start + treatmentDuration(row.treatment_id, treatments) };
}

export const rangesOverlap = (a, b) => a.start < b.end && b.start < a.end;

export function minutesToClock(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Eklenmek istenen randevunun çakıştığı ilk kaydı bulur.
 * Dönen: null | { type: 'staff' | 'client', session, from: '14:00', to: '15:00' }
 */
export function findConflict(candidate, sessions = [], treatments = []) {
  const range = slotRange(candidate, treatments);
  for (const s of sessions) {
    if (s.status === 'iptal' || (candidate.id && s.id === candidate.id)) continue;
    const sameStaff = Boolean(candidate.therapist_id) && s.therapist_id === candidate.therapist_id;
    const sameClient = Boolean(candidate.patient_id) && s.patient_id === candidate.patient_id;
    if (!sameStaff && !sameClient) continue;
    const other = slotRange(s, treatments);
    if (!rangesOverlap(range, other)) continue;
    return { type: sameStaff ? 'staff' : 'client', session: s, from: minutesToClock(other.start), to: minutesToClock(other.end) };
  }
  return null;
}

/** Toplu ekleme (tekrar, hafta kopyalama): çakışanları ayırır; listedekiler birbirleriyle de karşılaştırılır. */
export function splitConflicts(rows, sessions = [], treatments = []) {
  const accepted = [];
  const skipped = [];
  for (const row of rows) {
    if (findConflict(row, [...sessions, ...accepted], treatments)) skipped.push(row);
    else accepted.push(row);
  }
  return { accepted, skipped };
}

/**
 * Bir aralıkta boş olan personel (randevu sitesi için).
 * busy: { sessions, requests } — kimde olduğu belli olmayan kayıtlar birer kişilik yer kaplar.
 */
export function freeStaff(range, staffIds, busyRows, treatments = []) {
  const overlapping = busyRows.filter((r) => r.status !== 'iptal' && rangesOverlap(range, slotRange(r, treatments)));
  const unassigned = overlapping.filter((r) => !r.therapist_id).length;
  const free = staffIds.filter((id) => !overlapping.some((r) => r.therapist_id === id));
  return free.length > unassigned ? free : [];
}
