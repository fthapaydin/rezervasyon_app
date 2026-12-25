import { useState } from 'react';
import { CheckCircle2, Crown, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { getClinicSectorConfig } from '../lib/sectorUtils';
import { useToast } from '../components/ui/Toast';

/** Abonelik isteği: ödeme alınmaz, talep süper admine düşer. Süresi biten denemede de gönderilebilir. */
export default function UpgradeModal({ clinic, onClose }) {
  const { toast } = useToast();
  const sector = getClinicSectorConfig(clinic);
  const [selectedPlan, setSelectedPlan] = useState('yillik');
  const [upgradeSubmitting, setUpgradeSubmitting] = useState(false);
  const [upgradeSuccess, setUpgradeSuccess] = useState(false);

  const handleUpgradeRequest = async () => {
    setUpgradeSubmitting(true);
    try {
      const planLabel = selectedPlan === 'yillik' ? 'Yıllık Avantaj Paketi (₺2.000 / yıl)' : 'Aylık Standart Paket (₺250 / ay)';
      const { error } = await supabase.from('demo_requests').insert([{
        clinic_name: `[PAKET SATIN ALMA] ${clinic?.name || 'İşletme'}`,
        full_name: clinic?.owner_name || clinic?.name || 'Yetkili',
        phone: clinic?.phone || '-',
        email: clinic?.email || '',
        city: clinic?.city || '',
        plan: selectedPlan === 'yillik' ? 'yillik-kampanya' : 'aylik-standart',
        notes: `Seçilen plan: ${planLabel} | İşletme kaydı: ${clinic?.id || '-'} | İş türü: ${sector.shortLabel}`,
        status: 'bekliyor'
      }]);
      if (error) throw error;
      setUpgradeSuccess(true);
      toast.success('Talebiniz alındı. Ödeme ve fatura bilgileri e-postayla gönderilecek.', 'Talep alındı');
    } catch {
      const subject = encodeURIComponent(`Fizyotim Abonelik Aktivasyonu - ${clinic?.name || ''}`);
      const body = encodeURIComponent(`Merhaba,\n\n${clinic?.name || ''} işletmemiz için ${selectedPlan === 'yillik' ? 'Yıllık Avantaj Paketi (₺2.000/yıl)' : 'Aylık Standart Paket (₺250/ay)'} aboneliğini başlatmak istiyoruz.\n\nTelefon: ${clinic?.phone || ''}\nE-posta: ${clinic?.email || ''}`);
      window.location.href = `mailto:fatalsoft.inc@gmail.com?subject=${subject}&body=${body}`;
      setUpgradeSuccess(true);
    } finally {
      setUpgradeSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Crown size={18} className="text-emerald-400" />
            <h3 className="text-[15px] font-bold">Aboneliği başlat</h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {upgradeSuccess ? (
            <div className="text-center py-4 space-y-3">
              <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 size={26} />
              </div>
              <h4 className="text-[16px] font-bold text-slate-900">Talebiniz alındı</h4>
              <p className="text-[13px] text-slate-600 leading-relaxed">
                Ödeme ve fatura bilgileri <strong>{clinic?.email}</strong> adresine gönderilecek. Verileriniz olduğu gibi kalır. Sorularınız için <a href="mailto:fatalsoft.inc@gmail.com" className="text-emerald-600 font-bold underline">fatalsoft.inc@gmail.com</a> adresine de yazabilirsiniz.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-6 rounded-xl bg-slate-900 text-white text-[13px] font-semibold cursor-pointer"
              >
                Tamam
              </button>
            </div>
          ) : (
            <>
              <p className="text-[13px] text-slate-600">
                Komisyon ya da kurulum ücreti yok. Tüm modüller dahil.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedPlan('standart')}
                  className={`p-4 rounded-xl border-2 text-left transition cursor-pointer ${selectedPlan === 'standart' ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 hover:border-slate-300'}`}
                >
                  <div className="text-[12px] font-bold text-slate-700">Aylık</div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1">₺250 <span className="text-[11px] font-normal text-slate-500">/ ay</span></div>
                  <p className="text-[11px] text-slate-500 mt-1.5">Taahhüt yok, tüm özellikler dahil.</p>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedPlan('yillik')}
                  className={`p-4 rounded-xl border-2 text-left transition relative cursor-pointer ${selectedPlan === 'yillik' ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 hover:border-slate-300'}`}
                >
                  <span className="absolute -top-2.5 right-3 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                    4 ay ücretsiz
                  </span>
                  <div className="text-[12px] font-bold text-emerald-800">Yıllık</div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1">₺2.000 <span className="text-[11px] font-normal text-slate-500">/ yıl</span></div>
                  <p className="text-[11px] text-slate-600 mt-1.5">Aylık yaklaşık ₺166. Eski verilerin aktarımı dahil.</p>
                </button>
              </div>

              <button
                type="button"
                disabled={upgradeSubmitting}
                onClick={handleUpgradeRequest}
                className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[13px] transition cursor-pointer disabled:opacity-60"
              >
                {upgradeSubmitting ? 'Gönderiliyor...' : 'Talep gönder'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
