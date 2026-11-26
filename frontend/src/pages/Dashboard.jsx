import { useState, useEffect } from 'react';
import {
  MessageCircle, Users, Calendar, Wallet, CreditCard, Eye, EyeOff,
  CheckCircle2, Sparkles, Copy, Check, Crown, X, ArrowRight
} from 'lucide-react';
import { sendWhatsAppReminder } from '../lib/reminder';
import EmptyState from '../components/ui/EmptyState';
import { getSessionLocation } from '../lib/sessionLocationUtils';
import { LocationBadge } from '../components/common/LocationSelector';
import { getClinicSectorConfig } from '../lib/sectorUtils';
import { supabase } from '../lib/supabase';
import { useToast } from '../components/ui/Toast';

export default function Dashboard({ clinic, patients, sessions, payments, onPatientClick, setActiveTab, requests = [], onNavigateToRequests }) {
  const sector = getClinicSectorConfig(clinic);
  const { toast } = useToast();
  const [hideFinancials, setHideFinancials] = useState(() => {
    return localStorage.getItem('fizyo_hide_financials') === 'true';
  });
  const [copiedBookingLink, setCopiedBookingLink] = useState(false);
  const [dismissOnboarding, setDismissOnboarding] = useState(() => {
    return localStorage.getItem(`fizyo_onboarding_done_${clinic?.id || 'default'}`) === '1';
  });
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState('yillik');
  const [upgradeSubmitting, setUpgradeSubmitting] = useState(false);
  const [upgradeSuccess, setUpgradeSuccess] = useState(false);

  useEffect(() => {
    const handleStorage = () => {
      setHideFinancials(localStorage.getItem('fizyo_hide_financials') === 'true');
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('fizyo_hide_financials_changed', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('fizyo_hide_financials_changed', handleStorage);
    };
  }, []);

  const toggleHideFinancials = () => {
    setHideFinancials(prev => {
      const next = !prev;
      localStorage.setItem('fizyo_hide_financials', String(next));
      window.dispatchEvent(new Event('fizyo_hide_financials_changed'));
      return next;
    });
  };

  const bookingUrl = clinic?.slug
    ? `https://randevu.fizyotim.com/?klinik=${encodeURIComponent(clinic.slug)}`
    : 'https://randevu.fizyotim.com';

  const handleCopyBookingLink = async () => {
    try {
      await navigator.clipboard.writeText(bookingUrl);
      setCopiedBookingLink(true);
      toast.success('Online randevu bağlantınız panoya kopyalandı! Instagram biyografinize veya WhatsApp profilinize ekleyebilirsiniz.', 'Bağlantı Kopyalandı');
      setTimeout(() => setCopiedBookingLink(false), 3000);
    } catch {}
  };

  // Deneme süresi hesaplama
  const trialEndsIso = clinic?.trial_ends_at || clinic?.working_days?.trial_ends_at || clinic?.working_schedule?.trial_ends_at || null;
  const isTrialClinic = !clinic?.is_demo_sandbox && (clinic?.status === 'deneme' || Boolean(trialEndsIso));
  const remainingTrialDays = (() => {
    if (!trialEndsIso) return 14;
    const diff = Math.ceil((new Date(trialEndsIso).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    return Math.max(0, diff);
  })();

  const handleUpgradeRequest = async () => {
    setUpgradeSubmitting(true);
    try {
      const planLabel = selectedPlan === 'yillik' ? 'Yıllık Avantaj Paketi (₺2.000 / yıl)' : 'Aylık Standart Paket (₺250 / ay)';
      await supabase.from('demo_requests').insert([{
        clinic_name: `[PAKET SATIN ALMA] ${clinic?.name || 'İşletme'}`,
        contact_name: clinic?.owner_name || clinic?.name || 'Yetkili',
        phone: clinic?.phone || '',
        email: clinic?.email || '',
        city: clinic?.city || '',
        note: `Seçilen Plan: ${planLabel} | Klinik ID: ${clinic?.id || '-'} | Sektör: ${sector.key}`,
        status: 'bekliyor'
      }]);
      setUpgradeSuccess(true);
      toast.success('Abonelik aktivasyon talebiniz alındı! Ekibimiz ödeme ve fatura bilgilerini e-posta ile iletecektir.', 'Talep Alındı');
    } catch {
      const subject = encodeURIComponent(`Fizyotim Abonelik Aktivasyonu - ${clinic?.name || ''}`);
      const body = encodeURIComponent(`Merhaba,\n\n${clinic?.name || ''} işletmemiz için ${selectedPlan === 'yillik' ? 'Yıllık Avantaj Paketi (₺2.000/yıl)' : 'Aylık Standart Paket (₺250/ay)'} aboneliğini başlatmak istiyoruz.\n\nTelefon: ${clinic?.phone || ''}\nE-posta: ${clinic?.email || ''}`);
      window.location.href = `mailto:fatalsoft.inc@gmail.com?subject=${subject}&body=${body}`;
      setUpgradeSuccess(true);
    } finally {
      setUpgradeSubmitting(false);
    }
  };

  const totalRevenue = payments.reduce((sum, p) => sum + Number(p.amount), 0);
  const pending = sessions.filter(s => s.status === 'bekliyor');
  const completed = sessions.filter(s => s.status === 'tamamlandi');
  const pendingRequests = requests.filter(r => r.status === 'bekliyor');
  const totalSessionValue = sessions.reduce((sum, s) => sum + Number(s.treatment?.price || 0), 0);
  const totalDebt = Math.max(0, totalSessionValue - totalRevenue);

  const showOnboardingCard = !clinic?.is_demo_sandbox && !dismissOnboarding && (patients.length === 0 || sessions.length === 0);
  const completedSteps = 1 + (patients.length > 0 ? 1 : 0) + (sessions.length > 0 ? 1 : 0);

  const stats = [
    {
      label: `Toplam ${sector.clientSingular}`,
      value: patients.length,
      desc: `Kayıtlı aktif ${sector.clientSingular.toLowerCase()} portföyü`,
      icon: Users
    },
    {
      label: 'Bekleyen Seans',
      value: pending.length,
      desc: 'Günün ve haftanın takvimi',
      icon: Calendar
    },
    {
      label: 'Toplam Tahsilat',
      value: hideFinancials ? '•••• ₺' : `${totalRevenue.toLocaleString('tr-TR')} ₺`,
      desc: 'Kasa toplam nakit & kart',
      icon: Wallet,
      isFinancial: true
    },
    {
      label: 'Kalan Alacak',
      value: hideFinancials ? '•••• ₺' : `${totalDebt.toLocaleString('tr-TR')} ₺`,
      desc: 'Takip edilen açık bakiye',
      icon: CreditCard,
      isFinancial: true
    },
  ];

  return (
    <div className="space-y-6 font-[Inter]">
      {/* 14 Günlük Ücretsiz Deneme & Abonelik Satın Alma Çubuğu */}
      {isTrialClinic && (
        <div className="p-4 rounded-xl bg-gradient-to-r from-emerald-950 via-slate-900 to-slate-900 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border border-emerald-500/30 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-300 shrink-0">
              <Crown size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13px] font-bold text-white">14 Günlük Ücretsiz Deneme Hesabı</span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  {remainingTrialDays} gün kaldı
                </span>
              </div>
              <p className="text-[12px] text-slate-300 mt-0.5">
                Memnun kaldığınızda kesintisiz devam etmek ve ücretsiz veri aktarımı desteğinden yararlanmak için paketinizi seçebilirsiniz.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setUpgradeSuccess(false); setShowUpgradeModal(true); }}
            className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[12px] transition-colors shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            <span>Aboneliği Başlat (₺250/ay)</span>
            <ArrowRight size={14} />
          </button>
        </div>
      )}

      {/* Yeni Hesaplar İçin 3 Adımda Hızlı Kurulum Rehberi */}
      {showOnboardingCard && (
        <div className="bg-white rounded-xl border border-emerald-200 p-5 shadow-2xs space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center border border-emerald-200 shrink-0">
                <Sparkles size={16} />
              </div>
              <div>
                <h3 className="text-[14px] font-bold text-slate-900">
                  Hoş Geldiniz! İşletmenizi 2 Dakikada Canlıya Alın ({completedSteps}/3 Tamamlandı)
                </h3>
                <p className="text-[12px] text-slate-500">
                  Temel {sector.servicePlural.toLowerCase()} otomatik tanımlandı. İlk randevunuzu oluşturmak için aşağıdaki adımları izleyin:
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                localStorage.setItem(`fizyo_onboarding_done_${clinic?.id || 'default'}`, '1');
                setDismissOnboarding(true);
              }}
              className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              title="Rehberi Gizle"
            >
              <X size={16} />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 flex flex-col justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-bold text-emerald-900">
                <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                <span>1. Hesap &amp; 5 Hizmet Hazır</span>
              </div>
              <p className="text-[11px] text-emerald-800/80">Branşınıza özel varsayılan hizmet ve fiyatlar tanımlandı.</p>
              <button
                type="button"
                onClick={() => setActiveTab?.('treatments')}
                className="text-[11px] font-bold text-emerald-700 hover:underline text-left cursor-pointer"
              >
                Fiyatları Düzenle &rarr;
              </button>
            </div>

            <div className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2 ${patients.length > 0 ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
              <div className="flex items-center gap-2 text-[12px] font-bold text-slate-900">
                <CheckCircle2 size={15} className={patients.length > 0 ? 'text-emerald-600 shrink-0' : 'text-slate-300 shrink-0'} />
                <span>2. İlk {sector.clientSingular} Kaydını Açın</span>
              </div>
              <p className="text-[11px] text-slate-500">Ad, telefon ve paket seans sayısını girerek ilk kaydı oluşturun.</p>
              <button
                type="button"
                onClick={() => setActiveTab?.('patients')}
                className="h-7 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold w-fit cursor-pointer"
              >
                + {sector.clientSingular} Ekle
              </button>
            </div>

            <div className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2 ${sessions.length > 0 ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
              <div className="flex items-center gap-2 text-[12px] font-bold text-slate-900">
                <CheckCircle2 size={15} className={sessions.length > 0 ? 'text-emerald-600 shrink-0' : 'text-slate-300 shrink-0'} />
                <span>3. Takvim &amp; Online Randevu Linki</span>
              </div>
              <p className="text-[11px] text-slate-500">Randevu planlayın veya linkinizi Instagram profilinize yapıştırın.</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab?.('sessions')}
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Takvimi Aç
                </button>
                <button
                  type="button"
                  onClick={handleCopyBookingLink}
                  className="h-7 px-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  {copiedBookingLink ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                  <span>Link Kopyala</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Onay Bekleyen Randevu Talepleri Vurgu Bannerı */}
      {pendingRequests.length > 0 && (
        <div className="p-4 sm:p-5 rounded-xl bg-slate-900 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border border-slate-800 shadow-2xs">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-[14px] font-bold tracking-tight">
                Onay Bekleyen {pendingRequests.length} Yeni Randevu Talebi
              </h4>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                Yeni
              </span>
            </div>
            <p className="text-[12px] text-slate-400 mt-0.5 truncate">
              {pendingRequests[0]?.patient?.full_name ? `Son talep: ${pendingRequests[0].patient.full_name} (${pendingRequests[0].requested_date} - ${pendingRequests[0].requested_time?.substring(0, 5)})` : `${sector.clientPlural} online randevu takviminden talep oluşturdu.`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigateToRequests ? onNavigateToRequests() : (setActiveTab && setActiveTab('requests'))}
            className="h-8 px-4 rounded-lg bg-white text-slate-900 hover:bg-slate-100 font-semibold text-[12px] transition-colors shrink-0 cursor-pointer self-end sm:self-auto"
          >
            Talepleri İncele &amp; Onayla
          </button>
        </div>
      )}

      {/* Stat Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map(s => {
          const Icon = s.icon;
          return (
            <div
              key={s.label}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs hover:border-slate-300 transition-colors"
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                  {s.label}
                </span>
                <div className="flex items-center gap-1.5">
                  {s.isFinancial && (
                    <button
                      type="button"
                      onClick={toggleHideFinancials}
                      title={hideFinancials ? 'Tutarları Göster' : 'Tutarları Gizle'}
                      className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      {hideFinancials ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  )}
                  <div className="w-7 h-7 rounded-lg bg-slate-100/70 text-slate-500 flex items-center justify-center">
                    <Icon size={14} strokeWidth={2} />
                  </div>
                </div>
              </div>
              <p className={`text-2xl font-bold text-slate-900 tracking-tight ${hideFinancials && s.isFinancial ? 'font-mono tracking-wider' : ''}`}>
                {s.value}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">{s.desc}</p>
            </div>
          );
        })}
      </div>

      {/* Main Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
            <h3 className="text-[13px] font-bold text-slate-900">Yaklaşan Seans Randevuları</h3>
            <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
              {pending.length} bekliyor
            </span>
          </div>

          <div className="flex-1">
            {pending.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  title="Yaklaşan seans randevusu yok"
                  description="Şu an için bekleyen randevunuz bulunmuyor. Takvim üzerinden yeni bir seans ekleyebilirsiniz."
                />
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {pending.slice(0, 6).map(s => {
                  const patientInitial = s.patient?.full_name ? s.patient.full_name.charAt(0).toUpperCase() : '?';
                  return (
                    <div
                      key={s.id}
                      className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center text-[12px] font-bold shrink-0 border border-slate-200">
                          {patientInitial}
                        </div>
                        <div className="min-w-0">
                          <button
                            onClick={() => onPatientClick?.(s.patient?.id)}
                            className="text-[13px] font-semibold text-slate-900 hover:text-slate-600 transition-colors text-left block truncate cursor-pointer"
                          >
                            {s.patient?.full_name || `İsimsiz ${sector.clientSingular}`}
                          </button>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-[11px] text-slate-500 truncate max-w-[140px] sm:max-w-[200px]">
                              {s.treatment?.name || `${sector.serviceSingular} Seansı`}
                              {s.therapist?.full_name && (
                                <span className="text-slate-400"> • {s.therapist.full_name}</span>
                              )}
                            </span>
                            <LocationBadge location={getSessionLocation(s)} size="small" />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <p className="text-[12px] font-semibold text-slate-800 font-mono">
                            {s.session_time?.substring(0, 5)}
                          </p>
                          <p className="text-[10px] text-slate-400">
                            {new Date(s.session_date).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })}
                          </p>
                        </div>
                        <button
                          onClick={() => sendWhatsAppReminder(s)}
                          className="h-7 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                          title="WhatsApp Randevu Hatırlatması Gönder"
                        >
                          <MessageCircle size={12} />
                          <span className="hidden sm:inline">WhatsApp</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-4">
          <div className="bg-slate-900 rounded-xl p-5 text-white border border-slate-800 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-semibold tracking-wider uppercase text-slate-400 block">
                {sector.businessSingular} Ciro Durumu
              </span>
              <button
                type="button"
                onClick={toggleHideFinancials}
                title={hideFinancials ? 'Tutarları Göster' : 'Tutarları Gizle'}
                className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {hideFinancials ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <p className={`text-3xl font-bold tracking-tight text-white ${hideFinancials ? 'font-mono tracking-wider' : ''}`}>
              {hideFinancials ? '•••• ₺' : `${totalRevenue.toLocaleString('tr-TR')} ₺`}
            </p>
            <p className="text-[11px] text-slate-400 mt-1.5">
              Kayıtlı {payments.length} adet tahsilat işlemi üzerinden hesaplandı.
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs">
            <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-3">
              Seans Dağılım Özeti
            </h4>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-slate-400"></div>
                  <span className="text-[12px] font-medium text-slate-700">Bekleyen Randevular</span>
                </div>
                <span className="text-[12px] font-bold text-slate-900 font-mono">{pending.length}</span>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <span className="text-[12px] font-medium text-slate-700">Tamamlanan Seanslar</span>
                </div>
                <span className="text-[12px] font-bold text-slate-900 font-mono">{completed.length}</span>
              </div>

              <div className="flex items-center justify-between pt-2.5 border-t border-slate-100 px-1">
                <span className="text-[12px] font-semibold text-slate-500">Toplam Seans Kaydı</span>
                <span className="text-[13px] font-bold text-slate-900 font-mono">{sessions.length}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Abonelik Satın Alma / Aktivasyon Modalı */}
      {showUpgradeModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Crown size={18} className="text-emerald-400" />
                <h3 className="text-[15px] font-bold">Sınırsız Aboneliği Aktif Edin</h3>
              </div>
              <button onClick={() => setShowUpgradeModal(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {upgradeSuccess ? (
                <div className="text-center py-4 space-y-3">
                  <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                    <CheckCircle2 size={26} />
                  </div>
                  <h4 className="text-[16px] font-bold text-slate-900">Aktivasyon Talebiniz Alındı!</h4>
                  <p className="text-[13px] text-slate-600 leading-relaxed">
                    Mevcut verileriniz korunarak hesabınızın tam sürüme geçirilmesi için IBAN / kurumsal fatura bilgilerimiz <strong>{clinic?.email}</strong> adresinize iletilecektir. Hızlı işlem için <a href="mailto:fatalsoft.inc@gmail.com" className="text-emerald-600 font-bold underline">fatalsoft.inc@gmail.com</a> adresine de yazabilirsiniz.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowUpgradeModal(false)}
                    className="h-10 px-6 rounded-xl bg-slate-900 text-white text-[13px] font-semibold cursor-pointer"
                  >
                    Tamam
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-[13px] text-slate-600">
                    Hiçbir seans başı komisyon veya kurulum ücreti ödemeden tüm modülleri sınırsız kullanın:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedPlan('standart')}
                      className={`p-4 rounded-xl border-2 text-left transition cursor-pointer ${selectedPlan === 'standart' ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 hover:border-slate-300'}`}
                    >
                      <div className="text-[12px] font-bold text-slate-700">Aylık Standart</div>
                      <div className="text-2xl font-extrabold text-slate-900 mt-1">₺250 <span className="text-[11px] font-normal text-slate-500">/ ay</span></div>
                      <p className="text-[11px] text-slate-500 mt-1.5">Taahhütsüz aylık esnek kullanım, tüm özellikler dahil.</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedPlan('yillik')}
                      className={`p-4 rounded-xl border-2 text-left transition relative cursor-pointer ${selectedPlan === 'yillik' ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 hover:border-slate-300'}`}
                    >
                      <span className="absolute -top-2.5 right-3 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                        4 AY ÜCRETSİZ
                      </span>
                      <div className="text-[12px] font-bold text-emerald-800">Yıllık Avantaj Paketi</div>
                      <div className="text-2xl font-extrabold text-slate-900 mt-1">₺2.000 <span className="text-[11px] font-normal text-slate-500">/ yıl</span></div>
                      <p className="text-[11px] text-slate-600 mt-1.5">Aylık ~₺166 maliyet + Ücretsiz eski veri aktarımı dahil.</p>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={upgradeSubmitting}
                    onClick={handleUpgradeRequest}
                    className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[13px] transition cursor-pointer disabled:opacity-60"
                  >
                    {upgradeSubmitting ? 'Gönderiliyor...' : 'Seçilen Paketle Aktivasyon Talebi Oluştur'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
