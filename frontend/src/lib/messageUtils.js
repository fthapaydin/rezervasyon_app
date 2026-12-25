// OTOMATİK KOPYA — kaynak: rezervasyon_app/shared/messageUtils.js. Burada düzenlemeyin.
// Müşteriye giden mesajlar. Panel ve backend aynı metinleri kullanır.
// İşletme, Ayarlar'da kendi metnini yazabilir (working_days.message_templates).

export const MESSAGE_TYPES = [
  {
    key: 'approval',
    label: 'Randevu onaylanınca',
    text: 'Merhaba {ad}, {tarih} saat {saat} randevunuz onaylandı.\nHizmet: {hizmet}\n\n{isletme}'
  },
  {
    key: 'reminder',
    label: 'Hatırlatma',
    text: 'Merhaba {ad}, {tarih} saat {saat} randevunuzu hatırlatmak isteriz. Gelemeyecekseniz haber vermeniz yeterli.\n\n{isletme}'
  },
  {
    key: 'completed',
    label: 'Randevu tamamlanınca',
    text: 'Merhaba {ad}, bugün geldiğiniz için teşekkür ederiz.\n\n{isletme}'
  }
];

export const MESSAGE_VARIABLES = ['ad', 'tarih', 'saat', 'hizmet', 'personel', 'isletme'];

// Eski şablon değişkenleri de çalışır
const ALIASES = { hasta_adi: 'ad', tedavi_adi: 'hizmet', fizyoterapist_adi: 'personel', klinik_adi: 'isletme' };

function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return String(value || '');
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    .toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
}

/**
 * type: approval | reminder | completed
 * values: { ad, tarih: 'YYYY-MM-DD', saat, hizmet, personel, isletme }
 * templates: işletmenin kendi metinleri ({ approval: '…' }); boş olan için hazır metin kullanılır
 */
export function renderMessage(type, values = {}, templates = {}) {
  const custom = templates && typeof templates[type] === 'string' ? templates[type].trim() : '';
  const template = custom || (MESSAGE_TYPES.find((m) => m.key === type) || MESSAGE_TYPES[1]).text;
  const filled = { ...values, tarih: formatDate(values.tarih), saat: String(values.saat || '').slice(0, 5) };

  return template
    .split('\n')
    // Karşılığı boş olan "Hizmet: {hizmet}" gibi satırlar mesaja girmez
    .filter((line) => {
      const only = /^[^{}]*:\s*\{(\w+)\}\s*$/.exec(line);
      return !only || Boolean(filled[ALIASES[only[1]] || only[1]]);
    })
    .join('\n')
    .replace(/\{(\w+)\}/g, (whole, name) => {
      const key = ALIASES[name] || name;
      return MESSAGE_VARIABLES.includes(key) ? String(filled[key] || '') : whole;
    })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
