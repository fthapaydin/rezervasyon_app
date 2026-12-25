import { sessionPrice } from './balance.js';

// Excel'in Türkçe sürümünde doğrudan açılan CSV (noktalı virgül + UTF-8 BOM)

const STATUS_LABELS = {
  bekliyor: 'Bekliyor', tamamlandi: 'Tamamlandı', ertelendi: 'Ertelendi', iptal: 'İptal edildi', gelmedi: 'Gelmedi'
};

// Ad ve not alanlarını müşteri dolduruyor: "=" gibi başlayan metni Excel formül sanıp çalıştırmasın
function cell(value) {
  if (typeof value === 'number') return value.toLocaleString('tr-TR', { useGrouping: false });
  const text = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function buildCsv(headers, rows) {
  return '\uFEFF' + [headers, ...rows].map((row) => row.map(cell).join(';')).join('\r\n');
}

function downloadCsv(filename, headers, rows) {
  const url = URL.createObjectURL(new Blob([buildCsv(headers, rows)], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}_${localDate()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Takvimdeki kayıtlar. sector: getClinicSectorConfig(clinic) */
export function exportSessionsToExcel(sessions, sector) {
  if (!sessions?.length) return false;
  downloadCsv('randevular',
    ['Tarih', 'Saat', sector.clientSingular, 'Telefon', sector.serviceSingular, sector.staffSingular, 'Ücret (TL)', 'Durum'],
    sessions.map((s) => [
      s.session_date ? new Date(`${s.session_date}T00:00:00`).toLocaleDateString('tr-TR') : '',
      (s.session_time || '').substring(0, 5),
      s.patient?.full_name,
      s.patient?.phone,
      s.treatment?.name,
      s.therapist?.full_name,
      sessionPrice(s),
      STATUS_LABELS[s.status] || STATUS_LABELS.bekliyor
    ]));
  return true;
}

/** Personel ve hizmet kırılımı (Raporlar) */
export function exportStaffReportToExcel(data, sector) {
  if (!data?.length) return false;
  downloadCsv('personel_raporu',
    [sector.staffSingular, 'Unvan', sector.serviceSingular, 'Toplam', 'Tamamlanan', 'Bekleyen', 'Ertelenen / iptal', 'Tahmini tutar (TL)'],
    data.map((r) => [
      r.staff_name, r.staff_title, r.treatment_name,
      r.total_sessions || 0, r.completed_sessions || 0, r.pending_sessions || 0, r.cancelled_or_postponed || 0,
      Number(r.estimated_revenue || 0)
    ]));
  return true;
}
