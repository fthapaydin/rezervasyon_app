import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { Phone, Calendar, Clock, UserRound, CheckCircle, ArrowLeft, Search } from 'lucide-react';

const HOURS = [
  '08:00','08:30','09:00','09:30','10:00','10:30','11:00','11:30',
  '12:00','12:30','13:00','13:30','14:00','14:30','15:00','15:30',
  '16:00','16:30','17:00','17:30','18:00','18:30','19:00'
];

const RPC_ERRORS = {
  too_many_pending: 'Onay bekleyen 2 talebiniz var. İşletme bunları değerlendirmeden yeni talep oluşturamazsınız.',
  duplicate_slot: 'Bu tarih ve saat için zaten bekleyen bir talebiniz var.',
  invalid_slot: 'Geçmiş ya da çok ileri bir tarih seçilemez.',
  invalid_treatment: 'Seçilen hizmet bu işletmede bulunamadı.',
  clinic_unavailable: 'İşletme şu anda online randevu kabul etmiyor.'
};

// Faz 1: Portal yalnızca bağlantıdaki işletme (?clinic=slug) için çalışır ve veritabanına
// doğrudan değil, yalnızca herkese açık RPC'ler üzerinden erişir (isim maskeli döner).
function getClinicSlug() {
  const params = new URLSearchParams(window.location.search);
  return (params.get('clinic') || params.get('k') || '').trim().toLowerCase();
}

export default function PatientPortal() {
  const [step, setStep] = useState('phone'); // phone | form | success
  const [phone, setPhone] = useState('');
  const [clinic, setClinic] = useState(null);
  const [clinicMissing, setClinicMissing] = useState(false);
  const [patient, setPatient] = useState(null);
  const [treatments, setTreatments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    treatment_id: '',
    requested_date: '',
    requested_time: '',
    notes: ''
  });

  useEffect(() => {
    const slug = getClinicSlug();
    if (!slug) {
      setClinicMissing(true);
      return;
    }
    (async () => {
      const { data: c } = await supabase.rpc('public_get_clinic', { p_slug: slug });
      if (!c) {
        setClinicMissing(true);
        return;
      }
      setClinic(c);
      const { data: catalog } = await supabase.rpc('public_clinic_catalog', { p_clinic_id: c.id });
      setTreatments([...(catalog?.treatments || [])].sort((x, y) => String(x.name).localeCompare(String(y.name), 'tr')));
    })().catch(() => setClinicMissing(true));
  }, []);

  const handlePhoneSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const cleaned = phone.replace(/\D/g, '');
    if (cleaned.length < 10) {
      setError('Lütfen geçerli bir telefon numarası giriniz.');
      return;
    }
    if (!clinic) {
      setError('İşletme bilgisi yüklenemedi. Lütfen işletmenizin gönderdiği randevu bağlantısını kullanın.');
      return;
    }
    setLoading(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc('public_lookup_by_phone', { p_clinic_id: clinic.id, p_phone: cleaned });
      if (data?.code === 'rate_limited') {
        setError('Çok fazla sorgu yapıldı. Lütfen biraz sonra tekrar deneyin.');
        return;
      }
      if (rpcErr || !data?.found) throw new Error('Not found');
      const completed = (data.sessions || []).filter(s => s.status === 'tamamlandi').length;
      setPatient({ full_name: data.masked_name || 'Danışan', phone: cleaned, completed_sessions: completed });
      setStep('form');
    } catch {
      setError('Bu telefon numarasına kayıtlı danışan bulunamadı. Lütfen işletmenizle iletişime geçin.');
    } finally {
      setLoading(false);
    }
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    if (!form.treatment_id || !form.requested_date || !form.requested_time) {
      setError('Lütfen tüm alanları doldurunuz.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc('public_create_booking_request', {
        p_clinic_id: clinic.id,
        p_full_name: patient.full_name,
        p_phone: patient.phone,
        p_treatment_id: form.treatment_id,
        p_therapist_id: null,
        p_date: form.requested_date,
        p_time: form.requested_time,
        p_notes: form.notes || null,
        p_complaint: null
      });
      if (rpcErr) throw new Error(/rate_limited/.test(rpcErr.message) ? 'Kısa sürede çok fazla talep gönderildi. Lütfen daha sonra tekrar deneyin.' : 'Talep gönderilemedi. Lütfen tekrar deneyin.');
      if (!data?.ok) throw new Error(RPC_ERRORS[data?.code] || 'Talep oluşturulamadı.');
      setStep('success');
    } catch (err) {
      setError(err.message || 'Talep oluşturulurken hata oluştu. Lütfen tekrar deneyin.');
    } finally {
      setSubmitting(false);
    }
  };

  const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));

  const today = new Date().toISOString().split('T')[0];
  const maxDate = new Date();
  maxDate.setMonth(maxDate.getMonth() + 3);
  const maxDateStr = maxDate.toISOString().split('T')[0];

  return (
    <div className="min-h-screen bg-emerald-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">

        {/* Logo & Brand */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-emerald-600 rounded-2xl mb-4 shadow-lg shadow-emerald-200">
            <span className="text-white font-bold text-xl">FT</span>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Fizyotim</h1>
          <p className="text-sm text-gray-500 mt-1">Online Randevu Talebi</p>
        </div>

        {clinicMissing && (
          <div className="bg-white rounded-2xl shadow-sm border border-amber-200 p-6 mb-4 text-[13px] text-amber-800">
            Randevu talebi için lütfen işletmenizin size gönderdiği randevu bağlantısını kullanın.
          </div>
        )}
        {clinic && (
          <p className="text-center text-[13px] font-semibold text-gray-700 -mt-4 mb-6">{clinic.name}</p>
        )}

        {/* STEP 1: Phone */}
        {step === 'phone' && !clinicMissing && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
                <Phone size={18} className="text-emerald-600" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-gray-800">Kimlik Doğrulama</h2>
                <p className="text-[12px] text-gray-400">Kayıtlı telefon numaranızı girin</p>
              </div>
            </div>

            <form onSubmit={handlePhoneSubmit} className="space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-gray-500 mb-1.5">Telefon Numaranız</label>
                <div className="relative">
                  <Phone size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={11}
                    placeholder="05XXXXXXXXX"
                    value={phone}
                    onChange={e => {
                      setPhone(e.target.value.replace(/\D/g, '').slice(0, 11));
                      setError('');
                    }}
                    className="w-full h-11 pl-9 pr-4 rounded-xl border border-gray-200 text-[14px] font-medium tracking-wide focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 outline-none transition-all"
                    required
                  />
                </div>
              </div>

              {error && (
                <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || phone.replace(/\D/g, '').length < 10}
                className="w-full h-11 bg-emerald-600 text-white rounded-xl text-[14px] font-medium hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 shadow-sm"
              >
                {loading ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <><Search size={15} /> Devam Et</>
                )}
              </button>
            </form>

            <p className="text-center text-[11px] text-gray-400 mt-6">
              Sisteme kayıtlı değilseniz işletmeyi arayın.
            </p>
          </div>
        )}

        {/* STEP 2: Booking Form */}
        {step === 'form' && patient && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8">
            {/* Patient greeting */}
            <div className="bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-3 mb-6 flex items-center gap-3">
              <div className="w-9 h-9 bg-emerald-600 rounded-full flex items-center justify-center text-white text-[13px] font-bold shrink-0">
                {patient.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <p className="text-[13px] font-semibold text-emerald-800">Merhaba, {patient.full_name}!</p>
                {patient.complaint && (
                  <p className="text-[11px] text-emerald-600">{patient.complaint}</p>
                )}
              </div>
            </div>

            <form onSubmit={handleFormSubmit} className="space-y-5">
              {/* Treatment */}
              <div>
                <label className="block text-[12px] font-medium text-gray-500 mb-1.5">
                  Tedavi / Hizmet
                </label>
                <select
                  required
                  value={form.treatment_id}
                  onChange={e => set('treatment_id', e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-gray-200 text-[13px] focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 outline-none transition-all bg-white"
                >
                  <option value="">Tedavi seçiniz...</option>
                  {treatments.map(t => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>

              {/* Date */}
              <div>
                <label className="block text-[12px] font-medium text-gray-500 mb-1.5">
                  İstediğiniz Tarih
                </label>
                <input
                  required
                  type="date"
                  min={today}
                  max={maxDateStr}
                  value={form.requested_date}
                  onChange={e => set('requested_date', e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-gray-200 text-[13px] focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 outline-none transition-all"
                />
              </div>

              {/* Time Grid */}
              <div>
                <label className="block text-[12px] font-medium text-gray-500 mb-2">
                  İstediğiniz Saat
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {HOURS.map(h => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => set('requested_time', h)}
                      className={`h-9 rounded-lg text-[12px] font-medium border transition-all ${
                        form.requested_time === h
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-emerald-300 hover:text-emerald-700'
                      }`}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-[12px] font-medium text-gray-500 mb-1.5">Not (İsteğe Bağlı)</label>
                <textarea
                  rows={2}
                  placeholder="Ek bir bilgi eklemek ister misiniz?"
                  value={form.notes}
                  onChange={e => set('notes', e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-[13px] focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 outline-none transition-all resize-none"
                />
              </div>

              {error && (
                <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600">
                  {error}
                </div>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => { setStep('phone'); setError(''); }}
                  className="h-11 px-4 rounded-xl border border-gray-200 text-[13px] text-gray-600 hover:bg-gray-50 flex items-center gap-1.5"
                >
                  <ArrowLeft size={14} /> Geri
                </button>
                <button
                  type="submit"
                  disabled={submitting || !form.treatment_id || !form.requested_date || !form.requested_time}
                  className="flex-1 h-11 bg-emerald-600 text-white rounded-xl text-[14px] font-medium hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 shadow-sm"
                >
                  {submitting ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    'Randevu Talebi Gönder'
                  )}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* STEP 3: Success */}
        {step === 'success' && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8 text-center">
            <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-5">
              <CheckCircle size={32} className="text-emerald-600" />
            </div>
            <h2 className="text-xl font-bold text-gray-800 mb-2">Talebiniz Alındı!</h2>
            <p className="text-[13px] text-gray-500 leading-relaxed mb-6">
              Randevu talebiniz iletildi. İşletme en kısa sürede
              talebinizi inceleyerek onaylayacak ve sizinle iletişime geçecektir.
            </p>
            <div className="bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-3 text-[12px] text-emerald-700 mb-6">
              İstediğiniz tarih ve saat için randevunuz onay beklemektedir.
            </div>
            <button
              onClick={() => {
                setStep('phone');
                setPhone('');
                setPatient(null);
                setForm({ treatment_id:'', requested_date:'', requested_time:'', notes:'' });
              }}
              className="w-full h-11 border border-gray-200 rounded-xl text-[13px] text-gray-600 hover:bg-gray-50 transition-all"
            >
              Yeni Talep Oluştur
            </button>
          </div>
        )}

        <p className="text-center text-[11px] text-gray-400 mt-6">
          Fizyotim
        </p>
      </div>
    </div>
  );
}
