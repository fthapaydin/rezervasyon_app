import { supabase } from './supabase';
import { findConflict, slotRange, minutesToClock } from './conflictUtils';

/** Veritabanındaki çakışma koruması (sessions_no_overlap) kaydı reddettiyse true. */
export const isConflictError = (err) => err?.code === '23P01' || err?.message === 'session_conflict';

/** Çakışmayı kullanıcıya anlatan cümle. */
export function conflictMessage(conflict, { sector, staff = [] }) {
  const range = `${conflict.from}–${conflict.to}`;
  if (conflict.type === 'staff') {
    const name = staff.find((s) => s.id === conflict.session.therapist_id)?.full_name || sector.staffSingular;
    const client = conflict.session.patient?.full_name;
    return `${name} ${range} arasında dolu${client ? ` (${client})` : ''}. Başka bir saat ya da kişi seçin.`;
  }
  return `${sector.clientSingular} için ${range} arasında başka bir kayıt var.`;
}

export const DB_CONFLICT_MESSAGE = 'Bu saat az önce doldu ya da başka bir randevuyla çakışıyor. Sayfayı yenileyip tekrar deneyin.';

/** "14:00–15:30" */
export function sessionTimeRange(session, treatments) {
  const { start, end } = slotRange(session, treatments);
  return `${minutesToClock(start)}–${minutesToClock(end)}`;
}

function shiftDate(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Ekrandaki liste eski olabilir: çakışmayı o günlerin güncel kayıtlarıyla arar. */
export async function findFreshConflict(candidate, treatments) {
  const { data, error } = await supabase
    .from('sessions')
    .select('id, patient_id, therapist_id, treatment_id, session_date, session_time, status, patient:patients(full_name)')
    .gte('session_date', shiftDate(candidate.session_date, -1))
    .lte('session_date', shiftDate(candidate.session_date, 1));
  if (error) throw error;
  return findConflict(candidate, data || [], treatments);
}

/**
 * Talebi onaylar: önce randevu takvime yazılır, sonra talep kapatılır.
 * Böylece saat doluysa talep "onaylandı" görünüp takvimden kaybolmaz.
 * Çakışma varsa { conflict } döner ve hiçbir şey değişmez.
 */
export async function approveSessionRequest(request, { therapistId = null, notes = null, treatments = [] }) {
  const row = {
    patient_id: request.patient_id,
    treatment_id: request.treatment_id,
    therapist_id: therapistId,
    session_date: request.requested_date,
    session_time: request.requested_time,
    notes: notes || null,
    status: 'bekliyor'
  };
  const conflict = await findFreshConflict(row, treatments);
  if (conflict) return { conflict };

  const { data: created, error: insertError } = await supabase.from('sessions').insert([row]).select('id').single();
  if (insertError) throw insertError;

  const { error: updateError } = await supabase
    .from('session_requests')
    .update({ status: 'onaylandi', therapist_id: therapistId })
    .eq('id', request.id);
  if (updateError) {
    await supabase.from('sessions').delete().eq('id', created.id);
    throw updateError;
  }
  return { conflict: null };
}
