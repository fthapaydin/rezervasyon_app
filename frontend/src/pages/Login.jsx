import { useEffect, useState } from 'react';
import { ArrowRight, Check, ExternalLink, Minus } from 'lucide-react';

import LoginDialog from '../components/landing/LoginDialog';
import SignupDialog from '../components/landing/SignupDialog';
import ContactForm from '../components/landing/ContactForm';
import DayPreview from '../components/landing/DayPreview';
import {
  getClinicModules, getMarketingSectorKey, MODULES, SECTOR_LIST, SECTOR_PRESETS, setMarketingSectorKey
} from '../lib/sectorUtils';
import { buildSectorDemoDataset } from '../lib/demoSandboxData';

const CONTACT_EMAIL = 'fatalsoft.inc@gmail.com';
const BOOKING_URL = import.meta.env.VITE_BOOKING_URL || 'https://randevu.fizyotim.com';
const ALL_TABS = ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings'];

// Kapatılamayan, her işletmede bulunan bölümler
const CORE_FEATURES = [
  ['Takvim', 'Günlük ve haftalık görünüm. Mola saatine randevu düşmez, aynı kişiye aynı saatte ikinci kayıt açılmaz.'],
  ['Müşteri kaydı', 'Geçmiş randevular, notlar ve iletişim bilgileri tek kartta.'],
  ['Hizmetler', 'Ne sunduğunuzu, süresini ve fiyatını siz belirlersiniz.'],
  ['Ekip ve yetkiler', 'Her çalışan yalnızca izin verdiğiniz bölümleri görür.']
];

const formatPrice = (n) => (n > 0 ? `${n.toLocaleString('tr-TR')} ₺` : 'Ücretsiz');

export default function Login({ onLogin, initialOpenSignup = false }) {
  const [sector, setSector] = useState(() => SECTOR_PRESETS[getMarketingSectorKey()] || SECTOR_PRESETS.genel);
  const [dialog, setDialog] = useState(initialOpenSignup ? 'signup' : null); // null | 'login' | 'signup'

  // Tanıtım sayfası her zaman açık temada
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
  }, []);

  const closeDialog = () => setDialog(null);
  const brand = sector.id === 'genel' ? 'Fizyotim' : (sector.brandName || 'Fizyotim');
  const modules = getClinicModules({ working_days: { sector_type: sector.id } });

  // Kayıt olmadan, seçili iş türünün örnek verileriyle paneli açar
  const openDemo = () => {
    const { clinic } = buildSectorDemoDataset(sector.id);
    localStorage.setItem('fizyo_clinic', JSON.stringify(clinic));
    localStorage.setItem('fizyo_active_user', JSON.stringify({
      is_owner: true,
      role: 'admin',
      full_name: clinic.owner_name,
      email: clinic.email,
      clinic_id: clinic.id,
      allowed_tabs: ALL_TABS
    }));
    onLogin(clinic);
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-700">
      <header className="sticky top-0 z-30 bg-gray-50/95 border-b border-gray-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a href="#ust" className="text-lg font-semibold text-gray-900 tracking-tight">{brand}</a>
          <nav aria-label="Sayfa bölümleri" className="hidden md:flex items-center gap-7 text-sm text-gray-600">
            <a href="#size-gore" className="hover:text-gray-900">Kimler kullanır</a>
            <a href="#ozellikler" className="hover:text-gray-900">Özellikler</a>
            <a href="#fiyat" className="hover:text-gray-900">Fiyat</a>
            <a href="#iletisim" className="hover:text-gray-900">İletişim</a>
          </nav>
          <div className="flex items-center gap-1 sm:gap-2">
            <button type="button" onClick={() => setDialog('login')} className="h-9 px-3 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100 cursor-pointer">
              Giriş yap
            </button>
            <button type="button" onClick={() => setDialog('signup')} className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium cursor-pointer">
              Ücretsiz dene
            </button>
          </div>
        </div>
      </header>

      <main id="ust">
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 pb-16 sm:pt-20 sm:pb-24 grid lg:grid-cols-[1.1fr_1fr] gap-12 lg:gap-16 items-center">
          <div>
            <h1 className="text-4xl sm:text-5xl font-semibold text-gray-900 tracking-tight leading-[1.12] text-balance">
              {sector.marketing.heroTitle}
            </h1>
            <p className="mt-5 text-lg text-gray-600 leading-relaxed max-w-lg">{sector.marketing.heroDesc}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <button type="button" onClick={() => setDialog('signup')} className="h-12 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-medium cursor-pointer">
                14 gün ücretsiz dene
              </button>
              <button type="button" onClick={openDemo} className="h-12 px-6 rounded-xl border border-gray-300 bg-white hover:border-gray-400 text-gray-800 font-medium cursor-pointer">
                Örnek paneli gez
              </button>
            </div>
            <p className="mt-4 text-sm text-gray-500">Kart bilgisi istemiyoruz. Örnek panel için kayıt da gerekmiyor.</p>
          </div>
          <DayPreview sector={sector} />
        </section>

        <section id="size-gore" className="bg-white border-y border-gray-200 scroll-mt-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
            <h2 className="text-3xl font-semibold text-gray-900 tracking-tight">İşinizin diliyle gelir</h2>
            <p className="mt-3 text-gray-600 max-w-xl">
              Berberde “usta”, halı sahada “saha”, klinikte “hasta” yazar. Ne iş yaptığınızı seçin, nasıl geldiğine bakın.
            </p>

            <div className="mt-9 grid lg:grid-cols-[15rem_1fr] gap-8 lg:gap-12">
              <div role="group" aria-label="İş türü" className="flex flex-wrap lg:flex-col gap-1.5 lg:gap-0.5">
                {SECTOR_LIST.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={s.id === sector.id}
                    onClick={() => setSector(setMarketingSectorKey(s.id))}
                    className={`text-left px-3.5 py-2 rounded-lg text-sm cursor-pointer transition-colors ${
                      s.id === sector.id ? 'bg-emerald-50 text-emerald-800 font-semibold' : 'text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    {s.shortLabel}
                  </button>
                ))}
              </div>

              <div className="grid sm:grid-cols-2 gap-x-10 gap-y-9 content-start">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">Menüde yazanlar</h3>
                  <ul className="mt-3 space-y-2 text-sm text-gray-600">
                    {[sector.sessionPlural || 'Seanslar', sector.clientPlural, sector.staffPlural, sector.servicePlural].map((t, i) => <li key={i}>{t}</li>)}
                  </ul>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">Hazır gelen hizmetler</h3>
                  <ul className="mt-3 space-y-2 text-sm text-gray-600">
                    {sector.sampleServices.slice(0, 4).map((s) => (
                      <li key={s.name} className="flex justify-between gap-4">
                        <span>{s.name}</span>
                        <span className="shrink-0 tabular-nums text-gray-500">{formatPrice(s.price)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="sm:col-span-2 border-t border-gray-100 pt-7">
                  <h3 className="text-sm font-semibold text-gray-900">Açık gelen bölümler</h3>
                  <ul className="mt-3 grid sm:grid-cols-2 gap-x-10 gap-y-2 text-sm">
                    {MODULES.map((m) => (
                      <li key={m.key} className={`flex items-center gap-2 ${modules[m.key] ? 'text-gray-700' : 'text-gray-400'}`}>
                        {modules[m.key] ? <Check size={15} className="text-emerald-600" aria-hidden /> : <Minus size={15} aria-hidden />}
                        {m.label}
                        {!modules[m.key] && <span className="text-xs">(kapalı, isterseniz açarsınız)</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="ozellikler" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 scroll-mt-16">
          <h2 className="text-3xl font-semibold text-gray-900 tracking-tight">Lazım olanı açın, gerisi görünmesin</h2>
          <div className="mt-10 grid md:grid-cols-2 gap-12 lg:gap-20">
            <FeatureList title="Her hesapta var" items={CORE_FEATURES} />
            <FeatureList title="Ayarlardan açıp kapatılır" items={MODULES.map((m) => [m.label, m.description])} />
          </div>
          <a
            href={sector.id === 'genel' ? BOOKING_URL : `${BOOKING_URL}/?sektor=${sector.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-10 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:underline"
          >
            Müşterinizin göreceği randevu sayfasına bakın <ExternalLink size={14} aria-hidden />
          </a>
        </section>

        <section id="fiyat" className="bg-white border-y border-gray-200 scroll-mt-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
            <h2 className="text-3xl font-semibold text-gray-900 tracking-tight">Fiyat</h2>
            <p className="mt-3 text-gray-600 max-w-xl">Bütün bölümler iki seçenekte de var. Randevu başına komisyon ya da kurulum ücreti yok.</p>
            <div className="mt-9 grid md:grid-cols-2 rounded-2xl border border-gray-200 divide-y md:divide-y-0 md:divide-x divide-gray-200 max-w-4xl">
              <Plan title="Aylık" price="250 ₺" unit="/ ay" items={['İstediğiniz ay bırakabilirsiniz']} />
              <Plan
                title="Yıllık"
                price="2.000 ₺"
                unit="/ yıl"
                items={['Aylığa göre yılda 1.000 ₺ daha az', 'Eski müşteri listenizi biz aktarırız', 'Fiyat bir yıl sabit kalır']}
              />
            </div>
            <button type="button" onClick={() => setDialog('signup')} className="mt-8 inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium cursor-pointer">
              Önce 14 gün deneyin <ArrowRight size={16} aria-hidden />
            </button>
          </div>
        </section>

        <section id="iletisim" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 grid lg:grid-cols-[1fr_1.4fr] gap-10 lg:gap-16 scroll-mt-16">
          <div>
            <h2 className="text-3xl font-semibold text-gray-900 tracking-tight">Aklınıza takılan varsa yazın</h2>
            <p className="mt-3 text-gray-600">Birden fazla şubeniz varsa ya da listede işinizi bulamadıysanız birlikte bakalım.</p>
            <a href={`mailto:${CONTACT_EMAIL}`} className="mt-5 inline-block text-sm font-medium text-emerald-700 hover:underline">{CONTACT_EMAIL}</a>
          </div>
          <ContactForm sector={sector} contactEmail={CONTACT_EMAIL} />
        </section>
      </main>

      <footer className="border-t border-gray-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-wrap items-center justify-between gap-3 text-[13px] text-gray-500">
          <span>© {new Date().getFullYear()} {brand} · FatalSoft Bilişim Teknolojileri, Gebze / Kocaeli</span>
          <a href={BOOKING_URL} target="_blank" rel="noopener noreferrer" className="hover:text-gray-800">Randevu almak istiyorum</a>
        </div>
      </footer>

      {dialog === 'login' && <LoginDialog onClose={closeDialog} onLogin={onLogin} onSignup={() => setDialog('signup')} />}
      {dialog === 'signup' && <SignupDialog initialSector={sector.id} onClose={closeDialog} onLogin={onLogin} onShowLogin={() => setDialog('login')} />}
    </div>
  );
}

function FeatureList({ title, items }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-gray-500">{title}</h3>
      <dl className="mt-4 divide-y divide-gray-200 border-t border-gray-200">
        {items.map(([name, text]) => (
          <div key={name} className="py-4">
            <dt className="font-medium text-gray-900">{name}</dt>
            <dd className="mt-1 text-sm text-gray-600 leading-relaxed">{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Plan({ title, price, unit, items }) {
  return (
    <div className="p-6 sm:p-8">
      <h3 className="font-medium text-gray-900">{title}</h3>
      <p className="mt-3 text-gray-500"><span className="text-3xl font-semibold text-gray-900 tracking-tight">{price}</span> {unit}</p>
      <ul className="mt-5 space-y-2 text-sm text-gray-600">
        {items.map((t) => <li key={t}>{t}</li>)}
      </ul>
    </div>
  );
}
