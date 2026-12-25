// Veritabanı / sunucu hatasını kullanıcının anlayacağı cümleye çevirir (backend sendError ile aynı kodlar)
const BY_CODE = {
  '23P01': 'Bu saat dolu: başka bir randevuyla çakışıyor.',
  23505: 'Bu kayıt zaten var.',
  23503: 'Seçilen kayıt artık yok. Sayfayı yenileyip tekrar deneyin.',
  42501: 'Bu işlem için yetkiniz yok.',
  PGRST116: 'Kayıt bulunamadı ya da bu işlem için yetkiniz yok.'
};

export function errorText(err, fallback = 'İşlem tamamlanamadı. Lütfen tekrar deneyin.') {
  const fromServer = err?.response?.data?.error;
  if (fromServer) return fromServer;
  const message = String(err?.message || '');
  if (/patient_has_payments/.test(message)) return 'Bu kişinin tahsilat kaydı var; yalnızca ödeme yetkisi olan biri silebilir.';
  if (/patient_has_other_sessions/.test(message)) return 'Bu kişinin başka bir çalışanda randevusu var; yalnızca yönetici silebilir.';
  if (/trial_ended/.test(message)) return 'Deneme süreniz bitti; kayıtlarınız duruyor ama değişiklik yapılamıyor. Devam etmek için aboneliğinizi başlatın.';
  if (BY_CODE[err?.code]) return BY_CODE[err.code];
  if (/failed to fetch|network ?error|load failed/i.test(message)) return 'Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin.';
  // Kod taşıyan hatalar veritabanından gelir ve İngilizcedir; kodsuzlar bizim yazdığımız cümlelerdir
  return err?.code || !message ? fallback : message;
}

/** Güncelleme/silme hiçbir satıra dokunmadıysa (yetki yok ya da kayıt silinmiş) sessizce başarılı sayılmasın. */
export async function mustAffect(query) {
  const { data, error } = await query.select('id');
  if (error) throw error;
  if (!data?.length) throw Object.assign(new Error('no rows'), { code: 'PGRST116' });
  return data;
}

const PAGE = 1000;
/** Supabase tek istekte en çok 1000 satır döner; build() her sayfa için sorguyu yeniden kurar. */
export async function fetchAll(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order('id').range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}
