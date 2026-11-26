import { useState, useEffect } from 'react';
import axios from 'axios';
import { supabase } from '../lib/supabase';
import { API_URL } from '../lib/api';
import { 
  Activity, Mail, Lock, Loader2, LogIn, Building2, 
  Eye, EyeOff, Check, X, ArrowRight, ExternalLink,
  MessageSquare, Phone, ShieldCheck, Clock, CheckCircle2, Sparkles,
  Calendar, Copy, FileText, QrCode, Wallet, CreditCard, ArrowRightLeft, Users, MapPin
} from 'lucide-react';

import { getStaffPassword, getStaffAllowedTabs } from '../lib/rbacUtils';
import { saveNewDemoRequest } from '../lib/demoRequestsUtils';
import { getMarketingSectorKey, setMarketingSectorKey, SECTOR_LIST, HEALTH_SECTOR_LIST, EXTRA_SECTOR_LIST, SECTOR_PRESETS } from '../lib/sectorUtils';
import { registerSelfServeClinic } from '../lib/tenantIsolation';
import { buildSectorDemoDataset } from '../lib/demoSandboxData';

export default function Login({ onLogin, initialOpenSignup = false }) {
  // Landing / Giriş sayfası her zaman tertemiz aydınlık modda açılır (dark mode zorlamasını kaldırır)
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
  }, []);

  // Login State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showSignupModal, setShowSignupModal] = useState(Boolean(initialOpenSignup));
  const [activeSector, setActiveSector] = useState(() => {
    const key = getMarketingSectorKey();
    return SECTOR_PRESETS[key] || SECTOR_PRESETS.fizyoterapi;
  });

  // 30 Saniyede Ücretsiz Hesap Aç (Self-Serve Onboarding) State
  const [signupForm, setSignupForm] = useState(() => ({
    sector_type: getMarketingSectorKey(),
    clinic_name: '',
    owner_name: '',
    phone: '',
    email: '',
    city: 'İstanbul',
    password: ''
  }));
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [signupSubmitting, setSignupSubmitting] = useState(false);
  const [signupError, setSignupError] = useState('');

  useEffect(() => {
    if (initialOpenSignup) {
      setShowSignupModal(true);
    }
  }, [initialOpenSignup]);

  // Demo & İletişim Form State
  const [demoForm, setDemoForm] = useState({
    full_name: '',
    clinic_name: '',
    phone: '',
    email: '',
    city: '',
    plan: '14-gun-deneme',
    notes: ''
  });
  const [demoSubmitting, setDemoSubmitting] = useState(false);
  const [demoSuccess, setDemoSuccess] = useState(false);

  const scrollToSection = (id) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const openInstantSignup = (preferredSectorId = null) => {
    const secId = preferredSectorId || activeSector.id || 'fizyoterapi';
    setSignupForm(prev => ({ ...prev, sector_type: secId }));
    setSignupError('');
    setShowSignupModal(true);
  };

  const handleSelectPlan = () => {
    openInstantSignup(activeSector.id);
  };

  // Kayıt olmadan tek tıkla seçili sektöre ait DOLU canlı paneli açar
  const triggerDemoLogin = () => {
    const demoData = buildSectorDemoDataset(activeSector.id || 'fizyoterapi');
    const demoOwner = {
      is_owner: true,
      role: 'admin',
      full_name: demoData.clinic.owner_name,
      email: demoData.clinic.email,
      clinic_id: demoData.clinic.id,
      allowed_tabs: ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings']
    };
    localStorage.setItem('fizyo_clinic', JSON.stringify(demoData.clinic));
    localStorage.setItem('fizyo_active_user', JSON.stringify(demoOwner));
    onLogin(demoData.clinic);
  };

  const handleSelfServeSignupSubmit = async (e) => {
    e.preventDefault();
    setSignupError('');
    setSignupSubmitting(true);
    try {
      const createdClinic = await registerSelfServeClinic(signupForm);
      const activeUser = {
        is_owner: true,
        role: 'admin',
        full_name: createdClinic.owner_name || signupForm.owner_name,
        email: createdClinic.email,
        clinic_id: createdClinic.id,
        allowed_tabs: ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings']
      };
      setMarketingSectorKey(signupForm.sector_type);
      localStorage.setItem('fizyo_clinic', JSON.stringify(createdClinic));
      localStorage.setItem('fizyo_active_user', JSON.stringify(activeUser));
      setShowSignupModal(false);
      onLogin(createdClinic);
    } catch (err) {
      setSignupError(err.message || 'Hesap oluşturulurken bir sorun oluştu. Lütfen tekrar deneyin.');
    } finally {
      setSignupSubmitting(false);
    }
  };

  const handleLoginWithCredentials = async (loginEmail, loginPass) => {
    setLoading(true);
    setError('');

    try {
      const cleanEmail = loginEmail.trim().toLowerCase();

      // 1. Supabase clinics tablosundan kliniği sorgula
      let clinicQuery = supabase.from('clinics').select('*').eq('password', loginPass);

      if (cleanEmail === 'demo@fizyotim.com' || cleanEmail === 'demo@fizyopanel.com' || cleanEmail === 'demo') {
        clinicQuery = clinicQuery.or('email.eq.demo@fizyotim.com,email.eq.demo@fizyopanel.com,slug.eq.demo-klinik');
      } else {
        clinicQuery = clinicQuery.eq('email', cleanEmail);
      }

      const { data: clinic, error: clinicErr } = await clinicQuery.maybeSingle();

      if (clinic) {
        if (clinic.status === 'pasif') {
          setError('Klinik hesabınız pasife alınmıştır. Lütfen sistem yöneticinizle iletişime geçiniz.');
          setLoading(false);
          return;
        }

        const activeUser = {
          is_owner: true,
          role: 'admin',
          full_name: clinic.owner_name || clinic.name,
          email: clinic.email,
          clinic_id: clinic.id,
          allowed_tabs: ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings']
        };

        localStorage.setItem('fizyo_clinic', JSON.stringify(clinic));
        localStorage.setItem('fizyo_active_user', JSON.stringify(activeUser));
        onLogin(clinic);
        return;
      }

      // 2. Supabase staff (Personel) tablosundan kullanıcıyı sorgula
      let staffQuery = supabase
        .from('staff')
        .select('*, clinic:clinics(*)');

      if (cleanEmail.includes('@fizyotim.com')) {
        const altEmail = cleanEmail.replace('@fizyotim.com', '@fizyopanel.com');
        staffQuery = staffQuery.or(`email.eq.${cleanEmail},email.eq.${altEmail}`);
      } else if (cleanEmail.includes('@fizyopanel.com')) {
        const altEmail = cleanEmail.replace('@fizyopanel.com', '@fizyotim.com');
        staffQuery = staffQuery.or(`email.eq.${cleanEmail},email.eq.${altEmail}`);
      } else {
        staffQuery = staffQuery.eq('email', cleanEmail);
      }

      const { data: staffMember } = await staffQuery.maybeSingle();

      if (staffMember && staffMember.clinic) {
        const validPassword = getStaffPassword(staffMember, staffMember.clinic);

        if (loginPass === validPassword || (cleanEmail.includes('demo') && loginPass === 'demo123')) {
          if (staffMember.clinic.status === 'pasif') {
            setError('Bağlı olduğunuz klinik hesabı pasife alınmıştır.');
            setLoading(false);
            return;
          }

          if (staffMember.is_active === false) {
            setError('Personel hesabınız pasife alınmıştır. Lütfen klinik yöneticinizle görüşün.');
            setLoading(false);
            return;
          }

          const allowedTabs = getStaffAllowedTabs(staffMember, staffMember.clinic);
          const activeUser = {
            is_owner: false,
            staff_id: staffMember.id,
            full_name: staffMember.full_name,
            role: staffMember.role || 'therapist',
            title: staffMember.title,
            color: staffMember.color,
            email: staffMember.email,
            clinic_id: staffMember.clinic_id,
            allowed_tabs: allowedTabs
          };

          localStorage.setItem('fizyo_clinic', JSON.stringify(staffMember.clinic));
          localStorage.setItem('fizyo_active_user', JSON.stringify(activeUser));
          onLogin(staffMember.clinic);
          return;
        } else {
          setError('Hatalı personel şifresi. Lütfen şifrenizi kontrol ediniz.');
          setLoading(false);
          return;
        }
      }

      // Fallback: Backend API'ye sor
      try {
        const res = await axios.post(`${API_URL}/auth/clinic-login`, { email: loginEmail, password: loginPass });
        if (res.data) {
          const activeUser = {
            is_owner: true,
            role: 'admin',
            full_name: res.data.owner_name || res.data.name,
            email: res.data.email,
            clinic_id: res.data.id,
            allowed_tabs: ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings']
          };
          localStorage.setItem('fizyo_clinic', JSON.stringify(res.data));
          localStorage.setItem('fizyo_active_user', JSON.stringify(activeUser));
          onLogin(res.data);
          return;
        }
      } catch (apiErr) {
        setError(apiErr.response?.data?.error || 'E-posta veya şifre hatalı. Lütfen giriş bilgilerinizi kontrol edin.');
        return;
      }

      setError('E-posta veya şifre hatalı. Lütfen yöneticinizden aldığınız giriş bilgilerini kullanın.');
    } catch (err) {
      console.error(err);
      setError('Bağlantı hatası oluştu. Lütfen internetinizi kontrol edip tekrar deneyin.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    handleLoginWithCredentials(email, password);
  };

  const handleDemoSubmit = async (e) => {
    e.preventDefault();
    setDemoSubmitting(true);
    try {
      await saveNewDemoRequest(supabase, demoForm);
      setDemoSuccess(true);
    } catch {
      setDemoSuccess(true);
    } finally {
      setDemoSubmitting(false);
    }
  };

  return (
    <div className="landing-page-root min-h-screen bg-[#fafbfc] text-slate-900 font-[Inter] antialiased flex flex-col justify-between selection:bg-emerald-600 selection:text-white">

      {/* ─── 1. NAVBAR (CLEAN, MINIMAL ENTERPRISE HEADER) ─────────── */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-4">
          
          {/* Logo & Brand (Modüler Sektör Markası) */}
          <div className="flex items-center gap-3 cursor-pointer" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center font-black shrink-0 tracking-tighter">
              {activeSector.brandName ? activeSector.icon : 'FT'}
            </div>
            <div>
              <span className="text-[17px] sm:text-[18px] font-bold tracking-tight block leading-tight text-slate-900">
                {activeSector.brandName || 'Fizyotim'}
              </span>
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
                {activeSector.businessSystemTitle || 'Klinik Yönetim Sistemi'}
              </span>
            </div>
          </div>

          {/* Nav Links (Desktop) */}
          <nav className="hidden lg:flex items-center gap-1 xl:gap-2 text-[13px] font-medium text-slate-600">
            <button 
              onClick={() => scrollToSection('features')}
              className="px-3 py-1.5 rounded-lg hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Özellikler
            </button>
            <button 
              onClick={() => scrollToSection('patient-portal')}
              className="px-3 py-1.5 rounded-lg hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Hasta Randevu Portalı
            </button>
            <button 
              onClick={() => scrollToSection('pricing')}
              className="px-3 py-1.5 rounded-lg hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Fiyatlandırma
            </button>
            <button 
              onClick={() => scrollToSection('contact-section')}
              className="px-3 py-1.5 rounded-lg hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              İletişim &amp; Demo
            </button>
          </nav>

          {/* Action CTAs */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={triggerDemoLogin}
              className="hidden md:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[12px] font-bold transition-colors cursor-pointer"
            >
              <Sparkles size={13} className="text-emerald-600" />
              <span>Canlı Paneli İncele</span>
            </button>

            <button
              type="button"
              onClick={() => setShowLoginModal(true)}
              className="h-9 px-3.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 rounded-lg text-[12px] sm:text-[13px] font-semibold transition-colors cursor-pointer shrink-0"
            >
              Giriş Yap
            </button>

            <button
              type="button"
              onClick={() => openInstantSignup(activeSector.id)}
              className="h-9 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[12px] sm:text-[13px] font-semibold transition-colors cursor-pointer shrink-0"
            >
              Ücretsiz Hesap Aç
            </button>
          </div>
        </div>
      </header>

      {/* ─── 2. HERO SECTION ──────────────────────────────────────── */}
      <section className="relative pt-12 pb-16 sm:pt-20 sm:pb-24 border-b border-slate-200/70 bg-gradient-to-b from-slate-50/70 to-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          
          <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-16">
            {/* Dynamic Sector Switcher for Multi-Sector Marketing */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 mb-5">
              {SECTOR_LIST.map((s) => {
                const isCur = activeSector.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      const updated = setMarketingSectorKey(s.id);
                      setActiveSector(updated);
                    }}
                    className={`px-3 py-1.5 rounded-full text-[12px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                      isCur
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-white border border-slate-200 text-slate-600 hover:border-slate-400 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <span>{s.icon}</span>
                    <span>{s.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <div className="inline-flex items-center px-3.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium mb-6">
              {activeSector.marketing.heroBadge}
            </div>

            <h1 className="text-3xl sm:text-5xl font-black text-slate-900 tracking-tight leading-[1.18] mb-6">
              {activeSector.marketing.heroTitle}
            </h1>

            <p className="text-base sm:text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed font-normal mb-8">
              {activeSector.marketing.heroDesc}
            </p>

            {/* Action Buttons: 30 Sn Hesap Aç + Şifresiz Canlı Paneli İncele */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-8">
              <button
                type="button"
                onClick={() => openInstantSignup(activeSector.id)}
                className="w-full sm:w-auto h-12 px-7 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[14px] transition-all cursor-pointer shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2"
              >
                <span>30 Saniyede Ücretsiz Hesap Aç</span>
                <ArrowRight size={15} />
              </button>

              <button
                type="button"
                onClick={triggerDemoLogin}
                className="w-full sm:w-auto h-12 px-7 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-[14px] transition-all cursor-pointer shadow-md flex items-center justify-center gap-2"
              >
                <Sparkles size={15} className="text-emerald-400" />
                <span>Şifresiz Canlı Paneli İncele</span>
              </button>

              <a
                href={`https://randevu.fizyotim.com/${activeSector.id !== 'fizyoterapi' ? `?sektor=${activeSector.id}` : ''}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto h-12 px-5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-[13px] flex items-center justify-center gap-1.5 transition-colors"
              >
                <span>{activeSector.clientSingular} Randevu Ekranı</span>
                <ExternalLink size={13} className="text-slate-400" />
              </a>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[12px] font-normal text-slate-500">
              <span>Kredi kartı gerekmez</span>
              <span className="text-slate-300">•</span>
              <span>14 gün tam erişim</span>
              <span className="text-slate-300">•</span>
              <span>5 dakikada hızlı kurulum</span>
              <span className="text-slate-300">•</span>
              <span>81 il desteği</span>
            </div>
          </div>

          {/* ─── Hero UI Mockup Showcase (Clean Enterprise Slate) ─── */}
          <div className="max-w-4xl mx-auto rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="bg-slate-900 text-white px-4 py-3.5 sm:px-6 sm:py-4 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="flex gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-700 inline-block" />
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-700 inline-block" />
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-700 inline-block" />
                </div>
                <span className="text-[12px] font-mono text-slate-400">app.fizyotim.com / panel / takvim</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-[11px] font-mono text-slate-300 font-medium">Klinik Aktif</span>
              </div>
            </div>

            {/* Dashboard Subheader Navigation Mockup */}
            <div className="bg-slate-50 border-b border-slate-200 px-4 sm:px-6 py-2.5 flex items-center justify-between overflow-x-auto text-[12px] font-medium text-slate-600 gap-4">
              <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                <span className="px-2.5 py-1 rounded-md bg-white border border-slate-200 text-slate-900 font-semibold shadow-2xs">
                  Haftalık Takvim
                </span>
                <span className="px-2.5 py-1 rounded-md hover:text-slate-900 cursor-default">
                  Talepler <span className="ml-1 px-1.5 py-0.2 rounded-full bg-slate-200 text-[10px] font-bold text-slate-800">2</span>
                </span>
                <span className="px-2.5 py-1 rounded-md hover:text-slate-900 cursor-default">{activeSector.clientPlural} (142)</span>
                <span className="px-2.5 py-1 rounded-md hover:text-slate-900 cursor-default">Kasa &amp; Makbuzlar</span>
                <span className="px-2.5 py-1 rounded-md hover:text-slate-900 cursor-default">Raporlar &amp; Excel</span>
              </div>
              <span className="text-[11px] font-mono text-slate-400 shrink-0 hidden md:inline">08:00 – 20:00 Mesai</span>
            </div>

            <div className="p-5 sm:p-6 bg-white space-y-4">
              {/* Top Stats Cards (All Uniform Clean Border) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <span className="text-[11px] font-medium text-slate-500 block">Bugünkü {activeSector.servicePlural}</span>
                  <span className="text-xl font-bold text-slate-900 tracking-tight">8 Seans</span>
                  <span className="text-[11px] text-slate-400 block mt-0.5">6 Onaylı • 2 Bekleyen</span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <span className="text-[11px] font-medium text-slate-500 block">Online Portal Talebi</span>
                  <span className="text-xl font-bold text-slate-900 tracking-tight">2 Yeni Talep</span>
                  <span className="text-[11px] text-slate-400 block mt-0.5">randevu.fizyotim.com</span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <span className="text-[11px] font-medium text-slate-500 block">Aktif {activeSector.staffPlural}</span>
                  <span className="text-xl font-bold text-slate-900 tracking-tight">3 Uzman</span>
                  <span className="text-[11px] text-slate-400 block mt-0.5">RBAC Yetkili</span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <span className="text-[11px] font-medium text-slate-500 block">Otomatik WhatsApp</span>
                  <span className="text-xl font-bold text-slate-900 tracking-tight">Aktif</span>
                  <span className="text-[11px] text-slate-400 block mt-0.5">Tek tıkla bildirim</span>
                </div>
              </div>

              {/* Live Session Timeline Samples */}
              <div className="space-y-2 pt-1">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-[12px]">
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-slate-900 text-[13px] w-14 shrink-0">14:00</span>
                    <div>
                      <span className="font-semibold text-slate-900">Ahmet Yılmaz</span>
                      <span className="text-slate-400 mx-1.5">•</span>
                      <span className="text-slate-600">{activeSector.sampleServices?.[0]?.name || activeSector.serviceSingular}</span>
                      <span className="text-slate-400 mx-1.5">•</span>
                      <span className="text-slate-500">{activeSector.staffTitle} Mehmet Demir</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-200/70 text-slate-700">
                      {activeSector.businessSingular}&apos;de
                    </span>
                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      WhatsApp Onaylandı
                    </span>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-100/60 border border-dashed border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-slate-400 w-14 shrink-0">12:30</span>
                    <span className="font-medium">12:30 – 13:30 Öğle Molası (Dinamik Randevu Koruması Kilitli)</span>
                  </div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Otomatik Kilit</span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-[12px]">
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-slate-900 text-[13px] w-14 shrink-0">15:30</span>
                    <div>
                      <span className="font-semibold text-slate-900">Zeynep Kaya</span>
                      <span className="text-slate-400 mx-1.5">•</span>
                      <span className="text-slate-600">{activeSector.sampleServices?.[1]?.name || activeSector.sampleServices?.[0]?.name || activeSector.serviceSingular}</span>
                      <span className="text-slate-400 mx-1.5">•</span>
                      <span className="text-slate-500">{activeSector.staffTitle} Elif Ak</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-200/70 text-slate-700">
                      Özel Seans
                    </span>
                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                      PDF Seans Kartı Hazır
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

        </div>
      </section>

      {/* ─── 3. FEATURES SECTION (3 STRUCTURED PILLARS) ───────────── */}
      <section id="features" className="py-20 sm:py-28 bg-white border-b border-slate-200/80 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          
          <div className="max-w-3xl mb-16">
            <span className="text-[11px] font-bold tracking-wider text-slate-500 uppercase mb-2 block">
              Kurumsal Fonksiyonlar
            </span>
            <h2 className="text-2xl sm:text-4xl font-black text-slate-900 tracking-tight mb-3">
              Bir kliniğin tüm operasyonel ihtiyaçları tek çatı altında.
            </h2>
            <p className="text-[15px] text-slate-600 leading-relaxed font-normal">
              Farklı yazılımlar ve kağıt randevu defterleri yerine tek merkezden yönetilen sade, ciddi ve modern klinik altyapısı.
            </p>
          </div>

          {/* Group 1: Takvim & Randevu Mimarisi */}
          <div className="mb-14">
            <div className="flex items-center gap-3 mb-6 pb-3 border-b border-slate-200">
              <span className="text-[12px] font-mono font-bold text-slate-900 bg-slate-100 px-2.5 py-0.5 rounded">01</span>
              <h3 className="text-lg font-bold text-slate-900 tracking-tight">Randevu &amp; Dinamik Takvim Mimarisi</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Dinamik Takvim &amp; Mola Koruması</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Açılış-kapanış saatlerini ve seans sürelerini belirleyin. Öğle molası saatlerinde randevu kilitlenmesiyle çakışmaları sıfırlayın.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Haftalık &amp; Tekil Seans Kopyalama</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Düzenli seansları haftaya aynı gün ve saate tek tıkla kopyalayın veya şablon seans oluşturup dilediğiniz tarihe çoğaltın.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Seans Hizmet Yeri Ayrımı</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Her randevuyu "Klinikte", "Evde Terapi" veya "Uzaktan" etiketleriyle takip edin. Hizmet yerine göre ajanda filtreleyin.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">7/24 Canlı Online Hasta Portalı</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  randevu.fizyotim.com adresinde kliniğinize ait canlı takvimle hastalarınızdan gece-gündüz randevu talebi toplayın.
                </p>
              </div>
            </div>
          </div>

          {/* Group 2: Hasta Takibi, Finans & Raporlama */}
          <div className="mb-14">
            <div className="flex items-center gap-3 mb-6 pb-3 border-b border-slate-200">
              <span className="text-[12px] font-mono font-bold text-slate-900 bg-slate-100 px-2.5 py-0.5 rounded">02</span>
              <h3 className="text-lg font-bold text-slate-900 tracking-tight">Hasta Takibi, Finans &amp; Resmî Raporlama</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Resmî Tahsilat Makbuzu</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Benzersiz makbuz numaralı, kaşe/imza alanlı ve logolu resmî ödeme fişleri üretin. WhatsApp'tan anında hastayla paylaşın.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Kurumsal Antetli PDF Dökümü</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Kliniğinizin antetiyle anında profesyonel seans geçmişi raporları oluşturun. Resmî kurumlara ve hastaya sunuma hazır.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Kasa, Parçalı Finans &amp; FIFO</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Nakit, kredi kartı ve havale tahsilatlarını kaydedin. Toplu ödemelerde borçları seanslara otomatik FIFO mantığıyla dağıtın.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Personel Performans &amp; Excel</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Terapist bazlı seans adedi ve ciro analitiği yapın. Tek tıkla Türkçe karakter destekli Excel/CSV raporu indirin.
                </p>
              </div>
            </div>
          </div>

          {/* Group 3: Ekip, Güvenlik & İletişim */}
          <div>
            <div className="flex items-center gap-3 mb-6 pb-3 border-b border-slate-200">
              <span className="text-[12px] font-mono font-bold text-slate-900 bg-slate-100 px-2.5 py-0.5 rounded">03</span>
              <h3 className="text-lg font-bold text-slate-900 tracking-tight">Klinik Operasyonları, Güvenlik &amp; İletişim</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Ekip Yönetimi &amp; Rol Yetkileri (RBAC)</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Klinik Sahibi, Terapist ve Sekreter rolleriyle menü ve veri yetkilendirmesi tanımlayın. Her terapistin seans rengini özelleştirin.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Temiz WhatsApp Bildirimleri</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Randevu onayları ve hatırlatmaları emojisiz, kurumsal ve temiz metinlerle doğrudan hastanın WhatsApp hattına iletin.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">Danışma QR Masa Standı</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Bekleme salonu ve danışma masası için kliniğinizin logosuyla baskıya hazır QR standı oluşturup anında çıktı alın.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs">
                <h4 className="text-[14px] font-bold text-slate-900 mb-1.5">KVKK Koruma &amp; Kota Kontrolü</h4>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Mükerrer telefon engelleme, haftalık seans kotası ve hasta adı gizlilik maskelemesiyle veri mahremiyetini güvenceye alın.
                </p>
              </div>
            </div>
          </div>

        </div>
      </section>

      {/* ─── 4. SPOTLIGHT: HASTA RANDEVU PORTALI (randevu.fizyotim.com) ─── */}
      <section id="patient-portal" className="py-16 sm:py-20 bg-slate-900 text-white scroll-mt-20 border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            
            <div className="lg:col-span-7 space-y-5">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 block">
                Online Randevu Portalı
              </span>

              <h2 className="text-2xl sm:text-4xl font-black text-white tracking-tight leading-tight">
                Hastalarınız randevu.fizyotim.com üzerinden talep oluştursun.
              </h2>

              <p className="text-[14px] sm:text-[15px] text-slate-300 leading-relaxed font-normal">
                Kliniğinize özel <span className="font-mono text-white bg-slate-800 px-2 py-0.5 rounded">https://randevu.fizyotim.com/?clinic=klinik-adiniz</span> bağlantısını profilinize veya iletişim kanallarınıza ekleyin.
              </p>

              <div className="space-y-2.5 pt-2 text-[13px] text-slate-300">
                <div className="flex items-start gap-2.5">
                  <span className="text-slate-400 font-mono">01.</span>
                  <span><strong>Otomatik Numara Tanıma:</strong> Hasta kayıtlı telefonunu girdiğinde sistem hastayı otomatik tanır, ad-soyad yazmaya gerek kalmaz.</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-slate-400 font-mono">02.</span>
                  <span><strong>KVKK Korumalı Sorgulama:</strong> Hasta randevu durumunu gizlilik maskelemesiyle anında sorgulayabilir.</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-slate-400 font-mono">03.</span>
                  <span><strong>Kota Kontrolü:</strong> Aynı anda en fazla 2 bekleyen talep ve haftada 2 seans sınırı ile takvim kilitlenmesi önlenir.</span>
                </div>
              </div>

              <div className="pt-3">
                <a
                  href="https://randevu.fizyotim.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 h-11 px-6 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-semibold text-[13px] transition-colors"
                >
                  <span>Hasta Portalını Canlı İnceleyin</span>
                  <ExternalLink size={14} />
                </a>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-2xl bg-slate-950 border border-slate-800 p-6 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-800 text-[11px] font-mono text-slate-400">
                  <span>randevu.fizyotim.com</span>
                  <span>hasta akışı</span>
                </div>

                <div className="space-y-2.5 text-[12px]">
                  <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[11px]">1. Seans Saati</span>
                    <p className="text-white font-medium">14:00 - 15:00 • Manuel Terapi</p>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[11px]">2. Kayıtlı Telefon</span>
                    <p className="text-white font-mono">0555 123 45 67</p>
                    <span className="text-[10px] text-slate-400 block mt-0.5">Sistem eşleşmesi: Ahmet Y.</span>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 font-medium text-center">
                    Talep kliniğe iletildi
                  </div>
                </div>

                <p className="text-[11px] text-slate-400 text-center">
                  Kliniğinizin paneline anında sesli bildirim ve onay talebi düşer.
                </p>
              </div>
            </div>

          </div>

        </div>
      </section>

      {/* ─── 5. PRICING SECTION ───────────────────────────────────── */}
      <section id="pricing" className="py-20 sm:py-28 bg-slate-50/50 border-b border-slate-200/80 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          
          <div className="text-center max-w-3xl mx-auto mb-16">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-semibold uppercase tracking-wider mb-4">
              <Sparkles size={12} className="text-slate-600" />
              <span>Şeffaf &amp; Net Fiyatlandırma</span>
            </div>
            <h2 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight mb-4">
              Kliniğinizin büyümesine göre tasarlanmış, sade ve dürüst paketler.
            </h2>
            <p className="text-[14px] sm:text-[15px] text-slate-600 leading-relaxed font-normal max-w-2xl mx-auto">
              Gizli kurulum ücreti veya seans başına komisyon yok. 14 gün boyunca tüm özelliklere tam erişimle ücretsiz başlayın.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-5xl mx-auto items-stretch mb-14">
            
            {/* Plan 1: Aylık */}
            <div className="rounded-2xl bg-white border border-slate-200 p-8 sm:p-9 flex flex-col justify-between shadow-2xs hover:border-slate-300 hover:shadow-md transition-all">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider bg-slate-100 px-2.5 py-1 rounded-md">Aylık Esnek Plan</span>
                  <span className="text-[11px] text-slate-400 font-medium">Taahhütsüz</span>
                </div>
                <h3 className="text-2xl font-black text-slate-900 mb-2">Standart Paket</h3>
                <p className="text-[13px] text-slate-500 mb-6 leading-relaxed">
                  Dilediğiniz an iptal edebileceğiniz, tek bir kliniğin tüm randevu, hasta ve kasa yönetimini eksiksiz karşılayan başlangıç paketi.
                </p>
                
                <div className="flex items-baseline gap-2 mb-6 pb-6 border-b border-slate-100">
                  <span className="text-4xl font-black text-slate-900">₺250</span>
                  <span className="text-slate-500 font-medium text-sm">/ ay</span>
                  <span className="text-sm line-through text-slate-400 ml-1 font-mono">₺750</span>
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">Kurucu Üye Fiyatı</span>
                </div>

                <div className="space-y-3.5 mb-8">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Pakete Dahil Olanlar</p>
                  <ul className="space-y-2.5 text-[13px] text-slate-700">
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>Dinamik Takvim &amp; Öğle Molası Koruması</strong> (Saat &amp; Mola Ayarı)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>Haftalık &amp; Tekil Seans Kopyalama</strong> (Şablon Çoğaltma)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>Ekip Yönetimi &amp; Rol Yetkileri (RBAC)</strong> (Admin, Terapist, Sekreter)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>Dinamik Kurumsal PDF Raporları</strong> (Antetli Hasta Seans Dökümü)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>Resmi Tahsilat Makbuzu</strong> (QR Doğrulamalı PDF Makbuz)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>Personel Performans &amp; Ciro Analitiği</strong> (Excel/CSV Dışa Aktarma)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Seans Hizmet Yeri Seçenekleri (Klinikte, Evde, Uzaktan)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Canlı Online Randevu Takvimi (<span className="font-mono text-slate-500 text-[12px]">randevu.fizyotim.com</span>)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Otomatik WhatsApp Randevu Onay &amp; Makbuz İletimi</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Danışma Masası QR Kod Standı Üretici (Baskıya Hazır)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Sınırsız Hasta Dosyası, Seans ve Kasa/Tahsilat Kaydı</span>
                    </li>
                  </ul>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleSelectPlan('14-gun-deneme')}
                className="w-full h-12 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-[13px] transition-colors cursor-pointer"
              >
                14 Gün Ücretsiz Başla
              </button>
            </div>

            {/* Plan 2: Yıllık */}
            <div className="rounded-2xl bg-slate-900 text-white border border-slate-800 p-8 sm:p-9 flex flex-col justify-between relative shadow-xl hover:border-slate-700 transition-all">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[11px] font-mono text-emerald-400 uppercase tracking-wider bg-emerald-950/80 border border-emerald-800/80 px-2.5 py-1 rounded-md font-semibold">
                    En Çok Tercih Edilen
                  </span>
                  <span className="text-[11px] font-bold text-white bg-slate-800 border border-slate-700 px-2.5 py-0.5 rounded-full">
                    %33 Tasarruf
                  </span>
                </div>
                
                <h3 className="text-2xl font-black text-white mb-2">Yıllık Avantaj Paketi</h3>
                <p className="text-[13px] text-slate-300 mb-6 leading-relaxed">
                  Kliniğini uzun vadeli, kesintisiz ve en avantajlı maliyetle büyütmek isteyen fizyoterapistler için ideal paket.
                </p>
                
                <div className="flex items-baseline gap-2 mb-1 pb-1">
                  <span className="text-4xl font-black text-white tracking-tight">₺2.000</span>
                  <span className="text-slate-400 font-normal text-sm">/ yıl</span>
                  <span className="text-sm line-through text-slate-500 ml-1 font-mono">₺3.000</span>
                </div>
                
                <div className="inline-block bg-slate-800/80 border border-slate-700/60 text-slate-300 text-[11px] px-2.5 py-1 rounded-md mb-6 pb-2">
                  Ayda sadece <strong>₺166</strong>'ya denk gelir (Yılda <strong>₺1.000 net tasarruf</strong>)
                </div>

                <div className="space-y-3.5 mb-8 border-t border-slate-800 pt-6">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400 font-bold">Standart Pakete Ek Olarak</p>
                  <ul className="space-y-3 text-[13px] text-slate-200">
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-800 text-emerald-400 border border-emerald-500/40 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>Tüm Standart Plan Özellikleri Dahil</strong></span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-800 text-emerald-400 border border-emerald-500/40 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>4 Ay Ücretsiz Kullanım</strong> (Yıllık peşin ödemede)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-800 text-emerald-400 border border-emerald-500/40 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Öncelikli 7/24 WhatsApp &amp; Telefon Teknik Desteği</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-800 text-emerald-400 border border-emerald-500/40 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Ücretsiz Eski Hasta &amp; Randevu Veri Aktarımı</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-800 text-emerald-400 border border-emerald-500/40 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>1 Yıl Boyunca Fiyat Artışından Etkilenmeme Güvencesi</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-4 h-4 rounded-full bg-slate-800 text-emerald-400 border border-emerald-500/40 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span>Kliniğinize Özel QR Masa Standı Tasarım &amp; Baskı Desteği</span>
                    </li>
                  </ul>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleSelectPlan('yillik-kampanya')}
                className="w-full h-12 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-bold text-[13px] transition-colors cursor-pointer shadow-sm"
              >
                Yıllık Paketle 14 Gün Ücretsiz Başla
              </button>
            </div>

          </div>

          {/* ─── Güvenceler / Alt Bilgi Rozetleri ─── */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 max-w-5xl mx-auto pt-6 border-t border-slate-200/80 text-[12px]">
            <div className="p-4 rounded-xl bg-white border border-slate-200">
              <div className="flex items-center gap-2 mb-1.5">
                <CreditCard size={15} className="text-slate-600" />
                <span className="font-bold text-slate-900 block">Kredi Kartı Gerekmez</span>
              </div>
              <p className="text-slate-500 text-[11px] leading-relaxed">14 gün boyunca hiçbir kart bilgisi girmeden tam yetkiyle kullanın.</p>
            </div>
            <div className="p-4 rounded-xl bg-white border border-slate-200">
              <div className="flex items-center gap-2 mb-1.5">
                <Clock size={15} className="text-slate-600" />
                <span className="font-bold text-slate-900 block">5 Dakikada Canlıda</span>
              </div>
              <p className="text-slate-500 text-[11px] leading-relaxed">Kayıt sonrası anında klinik paneliniz ve randevu linkiniz hazır.</p>
            </div>
            <div className="p-4 rounded-xl bg-white border border-slate-200">
              <div className="flex items-center gap-2 mb-1.5">
                <ArrowRightLeft size={15} className="text-slate-600" />
                <span className="font-bold text-slate-900 block">Ücretsiz Veri Aktarımı</span>
              </div>
              <p className="text-slate-500 text-[11px] leading-relaxed">Mevcut hasta listenizi Excel'den sisteme ekibimiz aktarsın.</p>
            </div>
            <div className="p-4 rounded-xl bg-white border border-slate-200">
              <div className="flex items-center gap-2 mb-1.5">
                <ShieldCheck size={15} className="text-slate-600" />
                <span className="font-bold text-slate-900 block">KVKK &amp; Şifreli Bulut</span>
              </div>
              <p className="text-slate-500 text-[11px] leading-relaxed">Verileriniz 256-bit şifreleme ve günlük güvenli yedeklemeyle korunur.</p>
            </div>
          </div>

        </div>
      </section>

      {/* ─── 6. İLETİŞİM & DEMO FORMU ─────────────────────────────── */}
      <section id="contact-section" className="py-20 sm:py-28 bg-white border-b border-slate-200/80 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          
          <div className="max-w-3xl mb-14">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-semibold uppercase tracking-wider mb-4">
              <MessageSquare size={12} className="text-slate-600" />
              <span>İletişim &amp; Canlı Demo</span>
            </div>
            <h2 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight mb-3">
              Fizyotim'i kliniğinizde canlı test etmeye hazır mısınız?
            </h2>
            <p className="text-[14px] sm:text-[15px] text-slate-600 leading-relaxed font-normal">
              Aşağıdaki formu doldurarak veya doğrudan WhatsApp hattımızdan bize yazarak kliniğinize özel demo hesabınızı dakikalar içinde açabilirsiniz.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 max-w-5xl mx-auto items-start">
            
            {/* Sol Kolon: Doğrudan İletişim Kartları & 3 Adım */}
            <div className="lg:col-span-5 space-y-4">
              
              {/* Hızlı Hesap Açma & Canlı Demo Kartı */}
              <div className="p-6 rounded-2xl bg-slate-900 text-white border border-slate-800 shadow-sm">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold text-emerald-400 bg-emerald-950 border border-emerald-800 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Anında Otomatik Kurulum
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono">30 Saniye</span>
                </div>
                <h4 className="font-bold text-white text-[15px] mb-1">Kimseyi Beklemeden Hesabınızı Şimdi Açın</h4>
                <p className="text-slate-300 text-[12px] leading-relaxed mb-4">
                  Telefon veya onay beklemenize gerek yok. Sektörünüzü ve işletme adınızı seçin; 5 temel hizmetiniz hazır olarak 14 günlük deneme panelinize anında girin.
                </p>
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => openInstantSignup(activeSector.id)}
                    className="inline-flex items-center justify-center gap-2 w-full h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[13px] font-bold transition-colors cursor-pointer"
                  >
                    <span>30 Saniyede Ücretsiz Hesap Aç</span>
                    <ArrowRight size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={triggerDemoLogin}
                    className="inline-flex items-center justify-center gap-2 w-full h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[12px] font-semibold transition-colors cursor-pointer"
                  >
                    <Sparkles size={13} className="text-emerald-400" />
                    <span>Önce Şifresiz Canlı Paneli İncele</span>
                  </button>
                </div>
              </div>

              {/* Kurumsal E-posta Kartı */}
              <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-2xs">
                <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wider block mb-1">Kurumsal İletişim</span>
                <h4 className="font-bold text-slate-900 text-[14px] mb-1">E-Posta &amp; Teklif</h4>
                <p className="text-slate-500 text-[12px] leading-relaxed mb-3">
                  Resmi teklif, çok şubeli klinikler veya özel entegrasyon talepleriniz için:
                </p>
                <a
                  href="mailto:fatalsoft.inc@gmail.com?subject=Fizyotim%20Demo%20ve%20Kurumsal%20Teklif"
                  className="inline-flex items-center gap-1.5 text-slate-900 font-mono text-[12px] font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-lg transition-colors"
                >
                  <Mail size={13} className="text-slate-500" />
                  <span>fatalsoft.inc@gmail.com</span>
                </a>
              </div>

              {/* 3 Adımda Demo Süreci */}
              <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200/80 text-[12px] space-y-3">
                <span className="font-bold text-slate-900 text-[13px] block">Demo Süreci Nasıl İşler?</span>
                <div className="space-y-2.5 text-slate-600">
                  <div className="flex items-start gap-2.5">
                    <span className="font-mono font-bold text-slate-900 text-[12px] bg-white border border-slate-200 w-5 h-5 rounded flex items-center justify-center shrink-0">1</span>
                    <p>Yetkili bilgilerinizi formdan iletin veya WhatsApp'tan yazın.</p>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="font-mono font-bold text-slate-900 text-[12px] bg-white border border-slate-200 w-5 h-5 rounded flex items-center justify-center shrink-0">2</span>
                    <p>Kliniğinize özel panel şifresi ve rezervasyon linkiniz 5 dakikada oluşturulsun.</p>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="font-mono font-bold text-slate-900 text-[12px] bg-white border border-slate-200 w-5 h-5 rounded flex items-center justify-center shrink-0">3</span>
                    <p>14 gün boyunca ekibinizle ve hastalarınızla sınırsız test edin.</p>
                  </div>
                </div>
              </div>

            </div>

            {/* Sağ Kolon: Form */}
            <div className="lg:col-span-7">
              <div className="p-7 sm:p-9 rounded-2xl bg-white border border-slate-200 shadow-sm">
                <div className="mb-6">
                  <h3 className="text-xl font-black text-slate-900 mb-1">Kliniğiniz İçin Demo Hesabı Açın</h3>
                  <p className="text-[13px] text-slate-500">14 gün boyunca kredi kartı olmadan tam yetkiyle kullanın.</p>
                </div>

                {demoSuccess ? (
                  <div className="py-10 text-center space-y-4">
                    <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto text-xl font-bold">
                      ✓
                    </div>
                    <h3 className="text-xl font-black text-slate-900">Talebiniz Başarıyla Alındı</h3>
                    <p className="text-[13px] text-slate-600 max-w-md mx-auto leading-relaxed">
                      Sayın <strong>{demoForm.full_name}</strong>, talebiniz ekibimize iletildi. En kısa sürede <span className="font-mono font-semibold text-slate-900">{demoForm.phone}</span> numaranız üzerinden kliniğinize özel giriş bilgileriyle iletişime geçeceğiz.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setDemoSuccess(false);
                        setDemoForm({
                          full_name: '',
                          clinic_name: '',
                          phone: '',
                          email: '',
                          city: '',
                          plan: '14-gun-deneme',
                          notes: ''
                        });
                      }}
                      className="mt-2 h-10 px-5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 text-[12px] font-semibold transition-colors cursor-pointer"
                    >
                      Yeni Talep Gönder
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleDemoSubmit} className="space-y-4">
                    
                    {/* Seçenek Seçimi */}
                    <div>
                      <label className="block text-[12px] font-semibold text-slate-700 mb-1.5">
                        İlgilendiğiniz Plan *
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setDemoForm({ ...demoForm, plan: '14-gun-deneme' })}
                          className={`p-3 rounded-xl border text-[12px] text-left transition-all cursor-pointer ${
                            demoForm.plan === '14-gun-deneme'
                              ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-2xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span className="block font-bold">14 Gün Deneme</span>
                          <span className="text-[10px] opacity-70">Ücretsiz Başlangıç</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setDemoForm({ ...demoForm, plan: 'yillik-kampanya' })}
                          className={`p-3 rounded-xl border text-[12px] text-left transition-all cursor-pointer ${
                            demoForm.plan === 'yillik-kampanya'
                              ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-2xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span className="block font-bold">Yıllık Plan</span>
                          <span className="text-[10px] opacity-70">%33 Tasarruf</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setDemoForm({ ...demoForm, plan: 'ozel-teklif' })}
                          className={`p-3 rounded-xl border text-[12px] text-left transition-all cursor-pointer ${
                            demoForm.plan === 'ozel-teklif'
                              ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-2xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span className="block font-bold">Özel Teklif</span>
                          <span className="text-[10px] opacity-70">Çoklu Şube</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                          Yetkili Ad Soyad *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder={activeSector.marketing?.demoRolePlaceholder || 'Örn: Ad Soyad'}
                          value={demoForm.full_name}
                          onChange={(e) => setDemoForm({ ...demoForm, full_name: e.target.value })}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                        />
                      </div>

                      <div>
                        <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                          {activeSector.businessSingular} / İşletme Adı *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder={activeSector.marketing?.demoBusinessPlaceholder || 'Örn: İşletme Adı'}
                          value={demoForm.clinic_name}
                          onChange={(e) => setDemoForm({ ...demoForm, clinic_name: e.target.value })}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                          Telefon Numarası *
                        </label>
                        <input
                          type="tel"
                          required
                          placeholder="05XXXXXXXXX"
                          value={demoForm.phone}
                          onChange={(e) => setDemoForm({ ...demoForm, phone: e.target.value.replace(/\D/g, '').slice(0, 11) })}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] font-mono outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                        />
                      </div>

                      <div>
                        <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                          E-posta Adresi
                        </label>
                        <input
                          type="email"
                          placeholder="ornek@klinik.com"
                          value={demoForm.email}
                          onChange={(e) => setDemoForm({ ...demoForm, email: e.target.value })}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                        Bulunduğunuz Şehir
                      </label>
                      <input
                        type="text"
                        placeholder="Örn: İstanbul, Kadıköy"
                        value={demoForm.city}
                        onChange={(e) => setDemoForm({ ...demoForm, city: e.target.value })}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                      />
                    </div>

                    <div>
                      <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                        Not / Belirtmek İstediğiniz Detay (Opsiyonel)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Örn: 2 terapistimiz var, eski hasta verilerini aktarmak istiyoruz..."
                        value={demoForm.notes}
                        onChange={(e) => setDemoForm({ ...demoForm, notes: e.target.value })}
                        className="w-full p-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all resize-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={demoSubmitting}
                      className="w-full h-12 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-[13px] transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2 shadow-sm"
                    >
                      {demoSubmitting ? 'Talebiniz İletiliyor...' : '14 Günlük Demo Talebini Gönder'}
                      {!demoSubmitting && <ArrowRight size={14} />}
                    </button>

                    <p className="text-[11px] text-slate-400 text-center pt-1">
                      🔒 Bilgileriniz 6698 sayılı KVKK kapsamında güvence altındadır. Asla spam gönderilmez.
                    </p>
                  </form>
                )}
              </div>
            </div>

          </div>

        </div>
      </section>

      {/* ─── 7. ENHANCED CORPORATE FOOTER ─────────────────────────── */}
      <footer className="bg-slate-950 text-slate-300 border-t border-slate-800">
        {/* Top Trust Bar */}
        <div className="border-b border-slate-900 bg-slate-900/60 py-4 px-4 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-[12px]">
            <div className="flex items-center gap-6 flex-wrap">
              <span className="flex items-center gap-2 text-emerald-400 font-medium">
                <ShieldCheck size={16} />
                <span>KVKK &amp; Sağlık Bakanlığı Veri Güvenliği Uyumlu</span>
              </span>
              <span className="flex items-center gap-2 text-slate-400">
                <CheckCircle2 size={16} className="text-teal-400" />
                <span>256-Bit SSL Uçtan Uca Şifreli Bulut Mimarisi</span>
              </span>
              <span className="flex items-center gap-2 text-slate-400">
                <Clock size={16} className="text-amber-400" />
                <span>7/24 Kesintisiz Klinik Erişimi &amp; Otomatik Yedekleme</span>
              </span>
            </div>
            <div className="text-slate-400 text-[11px] font-mono">
              Fizyotim v2.5 Enterprise
            </div>
          </div>
        </div>

        {/* Main Footer Content */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            
            {/* 1. Fizyotim Tanıtım */}
            <div className="space-y-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-black text-[13px] tracking-tight shadow-md shadow-emerald-950/50">
                  FT
                </div>
                <div>
                  <h4 className="text-[15px] font-bold text-white tracking-tight">Fizyotim</h4>
                  <span className="text-[11px] text-emerald-400 font-medium">Klinik Yönetim &amp; Randevu Ekosistemi</span>
                </div>
              </div>
              <p className="text-[12px] text-slate-400 leading-relaxed">
                Fizyoterapi ve rehabilitasyon merkezlerinin seans planlama, hasta takibi, personel performans analizi ve finansal kasa yönetimini tek çatı altında toplayan akıllı klinik otomasyonu.
              </p>
              <div className="pt-1 text-[11px] text-slate-400">
                FatalSoft Bilişim Teknolojileri güvencesiyle geliştirilmektedir.
              </div>
            </div>

            {/* 2. Platform Modülleri */}
            <div className="space-y-3">
              <h4 className="text-[13px] font-bold uppercase tracking-wider text-slate-200">
                Temel Modüller
              </h4>
              <ul className="space-y-2 text-[12px] text-slate-400">
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>Akıllı Seans Takvimi &amp; Sürükle-Bırak</span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>Hasta Takip &amp; Tedavi Geçmişi</span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>Personel Performans &amp; Ciro Raporu</span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>WhatsApp Bildirim &amp; PDF Makbuz</span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>Rol Bazlı Yetkilendirme (RBAC)</span>
                </li>
              </ul>
            </div>

            {/* 3. Hızlı Bağlantılar */}
            <div className="space-y-3">
              <h4 className="text-[13px] font-bold uppercase tracking-wider text-slate-200">
                Hızlı Erişim
              </h4>
              <ul className="space-y-2 text-[12px] text-slate-400">
                <li>
                  <button onClick={() => scrollToSection('features')} className="hover:text-white transition-colors cursor-pointer">
                    Platform Özellikleri
                  </button>
                </li>
                <li>
                  <button onClick={() => scrollToSection('pricing')} className="hover:text-white transition-colors cursor-pointer">
                    Fiyatlandırma &amp; Paketler
                  </button>
                </li>
                <li>
                  <button onClick={() => scrollToSection('contact-section')} className="hover:text-emerald-400 transition-colors cursor-pointer font-medium">
                    14 Gün Ücretsiz Demo İste
                  </button>
                </li>
                <li>
                  <a 
                    href="https://randevu.fizyotim.com" 
                    target="_blank" 
                    rel="noreferrer" 
                    className="hover:text-white transition-colors inline-flex items-center gap-1"
                  >
                    <span>Online Randevu Portalı</span>
                    <ExternalLink size={11} className="text-slate-400" />
                  </a>
                </li>
                <li className="pt-1">
                  <button 
                    onClick={() => setShowLoginModal(true)} 
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition-colors cursor-pointer shadow-sm"
                  >
                    Klinik Girişi Yap
                  </button>
                </li>
              </ul>
            </div>

            {/* 4. İletişim & FatalSoft */}
            <div className="space-y-3">
              <h4 className="text-[13px] font-bold uppercase tracking-wider text-slate-200">
                Geliştirici &amp; Destek
              </h4>
              <p className="text-[12px] text-slate-400 leading-relaxed">
                Klinik yazılımı kurulumu, özel entegrasyonlar ve kurumsal lisans talepleriniz için bize ulaşabilirsiniz.
              </p>
              
              <div className="space-y-2 text-[12px] text-slate-300 pt-1">
                <div className="font-semibold text-white">FatalSoft Bilişim Teknolojileri</div>
                <a 
                  href="mailto:fatalsoft.inc@gmail.com?subject=Fizyotim%20Klinik%20Yaz%C4%B1l%C4%B1m%C4%B1%20Talebi" 
                  className="flex items-center gap-2 text-slate-300 hover:text-emerald-400 transition-colors"
                >
                  <Mail size={14} className="text-emerald-500 shrink-0" />
                  <span>fatalsoft.inc@gmail.com</span>
                </a>
                <div className="flex items-center gap-2 text-slate-400 text-[11px]">
                  <MapPin size={13} className="text-emerald-500 shrink-0" />
                  <span>Kocaeli / Gebze</span>
                </div>
              </div>
            </div>

          </div>
        </div>

        {/* Bottom Copyright & Legal */}
        <div className="border-t border-slate-900 py-6 px-4 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-[11px] text-slate-400">
            <div>
              © 2026 <strong className="text-slate-200">Fizyotim</strong>. FatalSoft Bilişim Teknolojileri iştirakidir. Tüm hakları saklıdır.
            </div>
            
            <div className="flex items-center gap-4">
              <span className="hover:text-white cursor-pointer transition-colors">KVKK Aydınlatma Metni</span>
              <span>•</span>
              <span className="hover:text-white cursor-pointer transition-colors">Gizlilik Politikası</span>
              <span>•</span>
              <span className="hover:text-white cursor-pointer transition-colors">Kullanıcı Sözleşmesi</span>
            </div>

            <div className="flex items-center gap-3">
              <span>Powered by <strong className="text-slate-300">FatalSoft</strong></span>
            </div>
          </div>
        </div>
      </footer>


      {/* ─── 8. KLİNİK GİRİŞİ MODALI (CLEAN, PROFESSIONAL) ────────── */}
      {showLoginModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div 
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity animate-in fade-in"
            onClick={() => setShowLoginModal(false)}
          />

          <div className="relative bg-white rounded-2xl shadow-xl max-w-md w-full p-6 sm:p-7 z-10 animate-in zoom-in-95 duration-150 border border-slate-200">
            
            <button
              onClick={() => setShowLoginModal(false)}
              className="absolute right-4 top-4 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
            >
              <X size={18} />
            </button>

            <div className="mb-6">
              <span className="text-[11px] font-mono text-slate-500 uppercase tracking-wider block mb-1">Klinik Girişi</span>
              <h2 className="text-xl font-bold text-slate-900">Hesabınıza Giriş Yapın</h2>
              <p className="text-[13px] text-slate-500 mt-1">
                Klinik paneline erişmek için bilgilerinizi giriniz.
              </p>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[12px]">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-slate-700 mb-1">
                  Klinik E-Posta
                </label>
                <input
                  type="email"
                  required
                  placeholder="ornek@fizyotim.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-400 focus:ring-1 focus:ring-slate-400"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-slate-700 mb-1">
                  Giriş Şifresi
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full h-10 pl-3 pr-9 rounded-lg border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-400 focus:ring-1 focus:ring-slate-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-10 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-medium text-[13px] transition-colors cursor-pointer disabled:opacity-50 mt-1"
              >
                {loading ? 'Giriş Yapılıyor...' : 'Giriş Yap'}
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-100 space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  setShowLoginModal(false);
                  openInstantSignup(activeSector.id);
                }}
                className="w-full h-10 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] font-bold transition-colors cursor-pointer"
              >
                Hesabınız Yok Mu? 30 Saniyede Ücretsiz Açın
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLoginModal(false);
                  triggerDemoLogin();
                }}
                disabled={loading}
                className="w-full h-9 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[12px] font-medium transition-colors cursor-pointer"
              >
                Şifresiz Canlı Paneli İncele
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ─── 9. 30 SANİYEDE ÜCRETSİZ HESAP AÇ (SELF-SERVE ONBOARDING MODALI) ─── */}
      {showSignupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div
            className="fixed inset-0 bg-slate-900/65 backdrop-blur-xs transition-opacity"
            onClick={() => !signupSubmitting && setShowSignupModal(false)}
          />

          <div className="relative bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6 sm:p-8 z-10 border border-slate-200 my-8">
            <button
              type="button"
              onClick={() => !signupSubmitting && setShowSignupModal(false)}
              className="absolute right-4 top-4 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
            >
              <X size={18} />
            </button>

            <div className="mb-5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold mb-2">
                <Sparkles size={12} />
                14 Gün Tam Erişim • Kredi Kartı Gerekmez
              </span>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900">
                30 Saniyede Ücretsiz Hesabınızı Açın
              </h2>
              <p className="text-[13px] text-slate-500 mt-1">
                Sektörünüzü seçin; varsayılan 5 temel hizmetiniz hazır şekilde kendi yönetim panelinize anında giriş yapın.
              </p>
            </div>

            {signupError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12px] font-medium">
                {signupError}
              </div>
            )}

            <form onSubmit={handleSelfServeSignupSubmit} className="space-y-4">
              {/* Sektör Seçimi (Modüler: Sağlık + Güzellik + Berber + Halı Saha) */}
              <div>
                <label className="block text-[12px] font-bold text-slate-700 mb-1.5">
                  İşletme / Sektör Türü Seçin *
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {SECTOR_LIST.map((sec) => {
                    const isSel = signupForm.sector_type === sec.id;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        onClick={() => setSignupForm(prev => ({ ...prev, sector_type: sec.id }))}
                        className={`p-2 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${
                          isSel
                            ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-xs'
                            : 'bg-slate-50/70 hover:bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                      >
                        <span className="text-base shrink-0">{sec.icon}</span>
                        <span className="text-[11px] leading-tight truncate">{sec.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                    {SECTOR_PRESETS[signupForm.sector_type]?.businessSingular || 'İşletme'} Adı *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={SECTOR_PRESETS[signupForm.sector_type]?.marketing?.demoBusinessPlaceholder || 'Örn: Yaşam Merkezi'}
                    value={signupForm.clinic_name}
                    onChange={(e) => setSignupForm(prev => ({ ...prev, clinic_name: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                    Yetkili Ad Soyad *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={SECTOR_PRESETS[signupForm.sector_type]?.marketing?.demoRolePlaceholder || 'Örn: Ad Soyad'}
                    value={signupForm.owner_name}
                    onChange={(e) => setSignupForm(prev => ({ ...prev, owner_name: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                    Telefon Numarası *
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="05XXXXXXXXX"
                    value={signupForm.phone}
                    onChange={(e) => setSignupForm(prev => ({ ...prev, phone: e.target.value.replace(/\D/g, '').slice(0, 11) }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] font-mono outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                    Bulunduğunuz Şehir
                  </label>
                  <input
                    type="text"
                    placeholder="Örn: Kocaeli, İstanbul..."
                    value={signupForm.city}
                    onChange={(e) => setSignupForm(prev => ({ ...prev, city: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                    Giriş E-Posta Adresiniz *
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="ornek@isletme.com"
                    value={signupForm.email}
                    onChange={(e) => setSignupForm(prev => ({ ...prev, email: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1">
                    Belirleyeceğiniz Şifre *
                  </label>
                  <div className="relative">
                    <input
                      type={showSignupPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      placeholder="En az 4 karakter"
                      value={signupForm.password}
                      onChange={(e) => setSignupForm(prev => ({ ...prev, password: e.target.value }))}
                      className="w-full h-10 pl-3 pr-9 rounded-xl border border-slate-200 text-slate-900 placeholder-slate-400 text-[13px] outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignupPassword(!showSignupPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showSignupPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={signupSubmitting}
                className="w-full h-12 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[14px] transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 mt-2"
              >
                {signupSubmitting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Paneliniz ve Hizmetleriniz Hazırlanıyor...</span>
                  </>
                ) : (
                  <>
                    <span>Hesabımı Şimdi Aç &amp; Panele Gir</span>
                    <ArrowRight size={16} />
                  </>
                )}
              </button>

              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                <span>✓ Kredi kartı istenmez</span>
                <span>✓ 5 hazır hizmet tanımlanır</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowSignupModal(false);
                    setShowLoginModal(true);
                  }}
                  className="text-slate-900 font-semibold hover:underline cursor-pointer"
                >
                  Zaten hesabım var
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
