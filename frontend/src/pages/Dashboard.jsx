import { trialDaysLeft, trialEnded } from '../lib/trial';
import { canSeeMoney, ownCalendarId } from '../lib/rbacUtils';
import { useState, useEffect } from 'react';
import { bookingUrlFor } from '../lib/bookingUrl';
import {
  MessageCircle, Users, Calendar, Wallet, CreditCard, Eye, EyeOff,
  CheckCircle2, Sparkles, Copy, Check, Crown, X, ArrowRight
} from 'lucide-react';
import { sendWhatsAppReminder } from '../lib/reminder';
import EmptyState from '../components/ui/EmptyState';
import { getSessionLocation } from '../lib/sessionLocationUtils';
import { LocationBadge } from '../components/common/LocationSelector';
import { getClinicSectorConfig } from '../lib/sectorUtils';
import { useToast } from '../components/ui/Toast';
import { listDebtors, sumPayments } from '../lib/balance';

export default function Dashboard({ clinic, activeUser, patients, sessions, payments, onPatientClick, setActiveTab, requests = [], onNavigateToRequests, onUpgrade }) {
  const sector = getClinicSectorConfig(clinic);
  const lc = (t) => (t || '').toLocaleLowerCase('tr-TR');
  const { toast } = useToast();
  const [hideFinancials, setHideFinancials] = useState(() => {
    return localStorage.getItem('fizyo_hide_financials') === 'true';
  });
  const [copiedBookingLink, setCopiedBookingLink] = useState(false);
  const [dismissOnboarding, setDismissOnboarding] = useState(() => {
    return localStorage.getItem(`fizyo_onboarding_done_${clinic?.id || 'default'}`) === '1';
  });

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

  const bookingUrl = bookingUrlFor(clinic);

  const handleCopyBookingLink = async () => {
    try {
      await navigator.clipboard.writeText(bookingUrl);
      setCopiedBookingLink(true);
      toast.success('Online randevu bağlantısı kopyalandı.', 'Bağlantı kopyalandı');
      setTimeout(() => setCopiedBookingLink(false), 3000);
    } catch {}
  };

  // Deneme süresi hesaplama
  const isTrialClinic = !clinic?.is_demo_sandbox && clinic?.status === 'deneme' && !trialEnded(clinic);
  const remainingTrialDays = trialDaysLeft(clinic) ?? 14;

  const totalRevenue = sumPayments(payments);
  const pending = sessions.filter(s => s.status === 'bekliyor');
  const completed = sessions.filter(s => s.status === 'tamamlandi');
  const pendingRequests = requests.filter(r => r.status === 'bekliyor');
  const totalDebt = listDebtors(patients, sessions, payments).reduce((sum, d) => sum + d.debt, 0);

  const showOnboardingCard = !clinic?.is_demo_sandbox && !ownCalendarId(activeUser) && !dismissOnboarding && (patients.length === 0 || sessions.length === 0);
  const completedSteps = 1 + (patients.length > 0 ? 1 : 0) + (sessions.length > 0 ? 1 : 0);

  const paymentsOn = canSeeMoney(clinic, activeUser);
  const stats = [
    {
      label: `Toplam ${sector.clientSingular}`,
      value: patients.length,
      desc: 'Kayıtlı toplam',
      icon: Users
    },
    {
      label: `Bekleyen ${lc(sector.sessionSingular)}`,
      value: pending.length,
      desc: 'Henüz tamamlanmamış',
      icon: Calendar
    },
    {
      label: 'Toplam tahsilat',
      value: hideFinancials ? '•••• ₺' : `${totalRevenue.toLocaleString('tr-TR')} ₺`,
      desc: 'Nakit ve kart toplamı',
      icon: Wallet,
      isFinancial: true
    },
    {
      label: 'Kalan alacak',
      value: hideFinancials ? '•••• ₺' : `${totalDebt.toLocaleString('tr-TR')} ₺`,
      desc: 'Açık bakiye',
      icon: CreditCard,
      isFinancial: true
    },
  ].filter((st) => paymentsOn || !st.isFinancial);

  return (
    <div className="space-y-6">
      {/* 14 Günlük Ücretsiz Deneme & Abonelik Satın Alma Çubuğu */}
      {isTrialClinic && (
        <div className="p-4 rounded-xl bg-white border border-gray-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-700 shrink-0">
              <Crown size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[14px] font-semibold text-gray-900">Deneme süresi</span>
                <span className="text-[12px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800">
                  {remainingTrialDays} gün kaldı
                </span>
              </div>
              <p className="text-[13px] text-gray-500 mt-0.5">
                Devam etmek isterseniz süre bitmeden aboneliğinizi başlatabilirsiniz; verileriniz olduğu gibi kalır.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onUpgrade}
            className="h-9 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-medium text-[13px] transition-colors shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            <span>Aboneliği başlat · ₺250/ay</span>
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
                  Başlangıç adımları ({completedSteps}/3)
                </h3>
                <p className="text-[12px] text-slate-500">
                  Temel {lc(sector.servicePlural)} sizin için eklendi. Kalan adımlar aşağıda.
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
              title="Gizle"
            >
              <X size={16} />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 flex flex-col justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-bold text-emerald-900">
                <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                <span>1. Hesap ve {lc(sector.servicePlural)} hazır</span>
              </div>
              <p className="text-[11px] text-emerald-800/80">Varsayılan {lc(sector.servicePlural)} ve fiyatlar eklendi.</p>
              <button
                type="button"
                onClick={() => setActiveTab?.('treatments')}
                className="text-[11px] font-bold text-emerald-700 hover:underline text-left cursor-pointer"
              >
                Fiyatları düzenle &rarr;
              </button>
            </div>

            <div className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2 ${patients.length > 0 ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
              <div className="flex items-center gap-2 text-[12px] font-bold text-slate-900">
                <CheckCircle2 size={15} className={patients.length > 0 ? 'text-emerald-600 shrink-0' : 'text-slate-300 shrink-0'} />
                <span>2. İlk kayıt: {sector.clientSingular}</span>
              </div>
              <p className="text-[11px] text-slate-500">Ad ve telefon girerek ilk kaydı oluşturun.</p>
              <button
                type="button"
                onClick={() => setActiveTab?.('patients')}
                className="h-7 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold w-fit cursor-pointer"
              >
                + {sector.clientSingular} ekle
              </button>
            </div>

            <div className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2 ${sessions.length > 0 ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
              <div className="flex items-center gap-2 text-[12px] font-bold text-slate-900">
                <CheckCircle2 size={15} className={sessions.length > 0 ? 'text-emerald-600 shrink-0' : 'text-slate-300 shrink-0'} />
                <span>3. Takvim ve online randevu bağlantısı</span>
              </div>
              <p className="text-[11px] text-slate-500">Takvime kayıt ekleyin ya da bağlantıyı paylaşın.</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab?.('sessions')}
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Takvimi aç
                </button>
                <button
                  type="button"
                  onClick={handleCopyBookingLink}
                  className="h-7 px-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  {copiedBookingLink ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                  <span>Bağlantıyı kopyala</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Onay Bekleyen Randevu Talepleri Vurgu Bannerı */}
      {pendingRequests.length > 0 && (
        <div className="p-4 sm:px-5 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h4 className="text-[14px] font-semibold text-amber-900">
              {pendingRequests.length} randevu talebi onay bekliyor
            </h4>
            <p className="text-[13px] text-amber-800/80 mt-0.5 truncate">
              {pendingRequests[0]?.patient?.full_name ? `Son talep: ${pendingRequests[0].patient.full_name} (${pendingRequests[0].requested_date} - ${pendingRequests[0].requested_time?.substring(0, 5)})` : 'Online randevu sayfasından yeni talepler var.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigateToRequests ? onNavigateToRequests() : (setActiveTab && setActiveTab('requests'))}
            className="h-9 px-4 rounded-lg bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 font-medium text-[13px] transition-colors shrink-0 cursor-pointer self-end sm:self-auto"
          >
            Taleplere git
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
                <span className="text-[11px] font-semibold text-slate-400 tracking-wider block">
                  {s.label}
                </span>
                <div className="flex items-center gap-1.5">
                  {s.isFinancial && (
                    <button
                      type="button"
                      onClick={toggleHideFinancials}
                      title={hideFinancials ? 'Tutarları göster' : 'Tutarları gizle'}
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
            <h3 className="text-[13px] font-bold text-slate-900">Yaklaşan {lc(sector.sessionPlural)}</h3>
            <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
              {pending.length} bekliyor
            </span>
          </div>

          <div className="flex-1">
            {pending.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  title={`Yaklaşan ${lc(sector.sessionSingular)} yok`}
                  description="Takvimden yeni kayıt ekleyebilirsiniz."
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
                              {s.treatment?.name || sector.serviceSingular}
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
                          onClick={() => sendWhatsAppReminder(s, clinic)}
                          className="h-7 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                          title="WhatsApp ile hatırlat"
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

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs">
            <h4 className="text-[11px] font-semibold text-slate-400 tracking-wider mb-3">
              {sector.sessionSingular} özeti
            </h4>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-slate-400"></div>
                  <span className="text-[12px] font-medium text-slate-700">Bekleyen</span>
                </div>
                <span className="text-[12px] font-bold text-slate-900 font-mono">{pending.length}</span>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <span className="text-[12px] font-medium text-slate-700">Tamamlanan</span>
                </div>
                <span className="text-[12px] font-bold text-slate-900 font-mono">{completed.length}</span>
              </div>

              <div className="flex items-center justify-between pt-2.5 border-t border-slate-100 px-1">
                <span className="text-[12px] font-semibold text-slate-500">Toplam kayıt</span>
                <span className="text-[13px] font-bold text-slate-900 font-mono">{sessions.length}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
