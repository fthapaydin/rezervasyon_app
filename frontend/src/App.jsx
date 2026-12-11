import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { supabase } from './lib/supabase';
import { useToast } from './components/ui/Toast';
import { playNotificationSound } from './lib/notificationSound';
import { useDarkMode } from './lib/useDarkMode';

import Sidebar from './components/layout/Sidebar';
import Header from './components/layout/Header';
import AnnouncementBanner from './components/AnnouncementBanner';
import AnnouncementsModal from './components/AnnouncementsModal';
import Login from './pages/Login';

import Dashboard from './pages/Dashboard';
import Patients from './pages/Patients';
import Treatments from './pages/Treatments';
import Sessions from './pages/Sessions';
import Staff from './pages/Staff';
import Payments from './pages/Payments';
import Reports from './pages/Reports';
import Requests from './pages/Requests';
import Settings from './pages/Settings';
import PatientPortal from './pages/PatientPortal';
import SuperAdmin from './pages/SuperAdmin';
import NotFound from './pages/NotFound';
import { getClinicSectorConfig, SECTOR_LIST, setMarketingSectorKey } from './lib/sectorUtils';
import { filterTenantData } from './lib/tenantIsolation';
import { buildSectorDemoDataset } from './lib/demoSandboxData';
import OfflineBanner from './components/common/OfflineBanner';

import { API_URL } from './lib/api';
import { clearSession, hasValidToken, refreshSession, setSessionExpiredHandler } from './lib/session';

const pageMeta = {
  dashboard:  { title: 'Dashboard',           subtitle: 'Klinik performansınızın genel görünümü' },
  patients:   { title: 'Hasta Yönetimi',       subtitle: 'Hasta kayıtlarını görüntüleyin ve yönetin' },
  sessions:   { title: 'Seans Takvimi',        subtitle: 'Haftalık takvim üzerinden randevu planlayın' },
  treatments: { title: 'Tedavi & Hizmetler',   subtitle: 'Sunduğunuz hizmetleri düzenleyin' },
  staff:      { title: 'Ekip & Personel',      subtitle: 'Fizyoterapistleri ve çalışan yetkilerini yönetin' },
  payments:   { title: 'Ödemeler',             subtitle: 'Tahsilat ve finans takibi' },
  reports:    { title: 'Raporlar',             subtitle: 'Grafikler ve istatistikler' },
  requests:   { title: 'Randevu Talepleri',    subtitle: 'Hastaların randevu taleplerini onaylayın veya reddedin' },
  settings:   { title: 'Klinik Ayarları',      subtitle: 'Logo, tema rengi, çalışma saatleri ve WhatsApp entegrasyonu' },
};

function App() {
  const { toast } = useToast();
  const [clinic, setClinic] = useState(() => {
    try {
      const saved = localStorage.getItem('fizyo_clinic');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const { isDark, toggle: toggleDark } = useDarkMode(Boolean(clinic));

  const [activeUser, setActiveUser] = useState(() => {
    try {
      const saved = localStorage.getItem('fizyo_active_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [activeTab, setActiveTab] = useState('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showAnnouncementsModal, setShowAnnouncementsModal] = useState(false);

  const [patients, setPatients] = useState([]);
  const [treatments, setTreatments] = useState([]);
  const [staff, setStaff] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [payments, setPayments] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false);

  const [selectedPatientId, setSelectedPatientId] = useState(null);
  const [openSignupOnLanding, setOpenSignupOnLanding] = useState(false);
  const lastPendingCountRef = useRef(null);

  const hostname = window.location.hostname.toLowerCase();
  const rawPath = window.location.pathname.replace(/\/+$/, '') || '/';

  // 1. randevu.fizyotim.com VEYA /portal rotası -> Doğrudan Hasta Portalı (Randevu Al)
  const isPortal = rawPath === '/portal' || hostname.startsWith('randevu.');
  if (isPortal) {
    return (
      <>
        <OfflineBanner />
        <PatientPortal />
      </>
    );
  }

  // 2. admin.fizyotim.com VEYA /superadmin /admin rotası -> Doğrudan SuperAdmin Paneli
  const isSuperAdmin = rawPath === '/superadmin' || 
                       rawPath === '/admin' || 
                       hostname.startsWith('admin.');
  if (isSuperAdmin) {
    return (
      <>
        <OfflineBanner />
        <SuperAdmin />
      </>
    );
  }

  // 3. Geçersiz / Tanımsız URL kontrolü (404 Sayfası)
  const validPaths = ['/', '/login', '/index.html'];
  const is404 = !validPaths.includes(rawPath);
  if (is404) {
    return (
      <>
        <OfflineBanner />
        <NotFound onGoHome={() => {
          window.history.pushState({}, '', '/');
          window.location.href = '/';
        }} />
      </>
    );
  }

  // Tarayıcı masaüstü bildirim izni iste
  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    }
  }, []);

  // Oturum: token yoksa/düşerse çıkış; varsa klinik ve yetkiler sunucudan tazelenir
  useEffect(() => {
    setSessionExpiredHandler(() => {
      clearSession();
      setClinic(null);
      setActiveUser(null);
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  useEffect(() => {
    if (!clinic?.id || clinic?.is_demo_sandbox) return;
    if (!hasValidToken()) {
      clearSession();
      setClinic(null);
      setActiveUser(null);
      return;
    }
    refreshSession()
      .then((s) => {
        if (s) {
          setClinic(s.clinic);
          setActiveUser(s.user);
        }
      })
      .catch(() => {});
  }, [clinic?.id, clinic?.is_demo_sandbox]);

  useEffect(() => {
    if (clinic?.id && (clinic?.is_demo_sandbox || hasValidToken())) {
      fetchData(true);
    }
  }, [clinic?.id]);

  // 🔔 1. Supabase Realtime Subscription (Yeni talep anında yakala - Sandbox demoda kapalı)
  useEffect(() => {
    if (!clinic?.id || clinic?.is_demo_sandbox) return;

    const channel = supabase
      .channel('new_request_realtime_channel')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'session_requests' },
        () => {
          fetchData(false);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [clinic?.id, clinic?.is_demo_sandbox]);

  // 🔔 2. Arka plan otomatik senkronizasyon (Her 25 saniyede bir sessiz kontrol)
  useEffect(() => {
    if (!clinic?.id || clinic?.is_demo_sandbox) return;

    const pollTimer = setInterval(() => {
      fetchData(false);
    }, 25000);

    return () => clearInterval(pollTimer);
  }, [clinic?.id, clinic?.is_demo_sandbox]);

  const pendingCount = requests.filter(r => r.status === 'bekliyor').length;

  // 🔔 3. Yeni talep geldiğinde anında Ses + Toast + Masaüstü Push uyarısı
  useEffect(() => {
    if (lastPendingCountRef.current !== null && pendingCount > lastPendingCountRef.current) {
      // Yeni bir talep eklendi!
      playNotificationSound();

      const latestReq = requests.find(r => r.status === 'bekliyor');
      const patientName = latestReq?.patient?.full_name || 'Bir hasta';

      toast.warning(
        `"${patientName}" online randevu talebinde bulundu!`,
        '🚨 Yeni Randevu Talebi!'
      );

      // Masaüstü bildirim
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          const notif = new Notification('🚨 Yeni Randevu Talebi!', {
            body: `${patientName} randevu talebi gönderdi. İncelemek için tıklayınız.`,
            icon: '/favicon.svg',
            tag: 'new-session-request',
            renotify: true
          });
          notif.onclick = () => {
            window.focus();
            setActiveTab('requests');
          };
        } catch {}
      }
    }

    lastPendingCountRef.current = pendingCount;
  }, [pendingCount, requests]);

  // 🔔 4. Onay bekleyen talep varken "Dakikada Bir" Sesli Hatırlatma
  useEffect(() => {
    if (pendingCount === 0) return;

    // Her 60 saniyede bir (1 dakika) personeli uyarmak için ses çal
    const minuteReminder = setInterval(() => {
      playNotificationSound();
    }, 60000);

    return () => clearInterval(minuteReminder);
  }, [pendingCount]);

  // 🔔 5. Sekme Başlığı Yanıp Sönme Efekti (Arka plandaki kullanıcı için)
  useEffect(() => {
    if (pendingCount === 0) {
      document.title = 'Fizyotim — Klinik Yönetim Sistemi';
      return;
    }

    let toggle = false;
    const titleBlinker = setInterval(() => {
      document.title = toggle 
        ? `🚨 (${pendingCount}) YENİ RANDEVU! — Fizyotim` 
        : `🔔 Onay Bekleyen Talep (${pendingCount}) — Fizyotim`;
      toggle = !toggle;
    }, 1200);

    return () => {
      clearInterval(titleBlinker);
      document.title = 'Fizyotim — Klinik Yönetim Sistemi';
    };
  }, [pendingCount]);

  const fetchData = async (showSpinner = true) => {
    if (clinic?.is_demo_sandbox) {
      const secKey = clinic?.working_schedule?.sector_type || clinic?.working_days?.sector_type || 'fizyoterapi';
      const demoData = buildSectorDemoDataset(secKey);
      setPatients(demoData.patients);
      setTreatments(demoData.treatments);
      setStaff(demoData.staff);
      setSessions(demoData.sessions);
      setPayments(demoData.payments);
      setRequests(demoData.requests);
      setLoading(false);
      return;
    }

    if (showSpinner) setLoading(true);
    try {
      // Güncel klinik kaydını ve tüm ham tabloları çekip tenant bazında %100 izole et
      const [clRes, pRes, tRes, staffRes, sRes, payRes, reqRes] = await Promise.all([
        supabase.from('clinics').select('id, working_schedule, working_days').eq('id', clinic.id),
        supabase.from('patients').select('*').order('created_at', { ascending: false }),
        supabase.from('treatments').select('*').order('created_at', { ascending: true }),
        supabase.from('staff').select('*').order('created_at', { ascending: true }),
        supabase.from('sessions').select('*, patient:patients(id, full_name, phone, total_sessions), treatment:treatments(name, price), therapist:staff(id, full_name, role, title, color)').order('session_date', { ascending: true }),
        supabase.from('payments').select('*, patient:patients(id, full_name, phone, email), session:sessions(id, session_date, session_time, treatment:treatments(name, price), therapist:staff(id, full_name, role, title, color))').order('payment_date', { ascending: false }),
        supabase.from('session_requests').select('*, patient:patients(id, full_name, phone), treatment:treatments(name, price), therapist:staff(id, full_name, role, title, color)').order('created_at', { ascending: false }),
      ]);

      // Başka kliniklere ait olan patient ID'lerini haritala
      const otherClinicsPatients = new Set();
      let freshCurrentClinic = clinic;
      (clRes.data || []).forEach(c => {
        if (c.id === clinic.id) {
          freshCurrentClinic = { ...clinic, working_schedule: c.working_schedule || clinic.working_schedule, working_days: c.working_days || clinic.working_days };
        } else {
          const cWs = c.working_schedule || c.working_days || {};
          if (Array.isArray(cWs.tenant_patient_ids)) {
            cWs.tenant_patient_ids.forEach(pid => otherClinicsPatients.add(pid));
          }
        }
      });

      const isolated = filterTenantData(
        freshCurrentClinic,
        {
          patients: pRes.data || [],
          treatments: tRes.data || [],
          staff: staffRes.data || [],
          sessions: sRes.data || [],
          payments: payRes.data || [],
          requests: reqRes.data || []
        },
        otherClinicsPatients
      );

      setPatients(isolated.patients);
      setTreatments(isolated.treatments);
      setStaff(isolated.staff);
      setSessions(isolated.sessions);
      setPayments(isolated.payments);
      setRequests(isolated.requests);
    } catch (e) {
      console.error('Veri çekme hatası:', e);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  const handleClinicUpdated = (rawClinic) => {
    const { password: _pw, ...updatedClinic } = rawClinic || {};
    localStorage.setItem('fizyo_clinic', JSON.stringify(updatedClinic));
    setClinic(updatedClinic);
  };

  const handleLogin = (loggedClinic) => {
    setClinic(loggedClinic);
    try {
      const savedUser = localStorage.getItem('fizyo_active_user');
      if (savedUser) {
        setActiveUser(JSON.parse(savedUser));
      } else {
        const defaultOwner = {
          is_owner: true,
          role: 'admin',
          full_name: loggedClinic.owner_name || loggedClinic.name,
          email: loggedClinic.email,
          clinic_id: loggedClinic.id,
          allowed_tabs: ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings']
        };
        setActiveUser(defaultOwner);
        localStorage.setItem('fizyo_active_user', JSON.stringify(defaultOwner));
      }
    } catch {}
  };

  const handleLogout = () => {
    clearSession();
    setClinic(null);
    setActiveUser(null);
  };

  // Aktif kullanıcı boşsa ve klinik varsa varsayılan sahip oluştur
  useEffect(() => {
    if (clinic && !activeUser) {
      try {
        const savedUser = localStorage.getItem('fizyo_active_user');
        if (savedUser) {
          setActiveUser(JSON.parse(savedUser));
        } else {
          const defaultOwner = {
            is_owner: true,
            role: 'admin',
            full_name: clinic.owner_name || clinic.name,
            email: clinic.email,
            clinic_id: clinic.id,
            allowed_tabs: ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings']
          };
          setActiveUser(defaultOwner);
          localStorage.setItem('fizyo_active_user', JSON.stringify(defaultOwner));
        }
      } catch {}
    }
  }, [clinic, activeUser]);

  // Sekme Koruması: Personel izinli olmadığı bir sekmedeyse izinli ilk sekmeye yönlendir
  useEffect(() => {
    if (activeUser && activeUser.role !== 'admin' && Array.isArray(activeUser.allowed_tabs)) {
      if (activeUser.allowed_tabs.length > 0 && !activeUser.allowed_tabs.includes(activeTab)) {
        setActiveTab(activeUser.allowed_tabs[0]);
      }
    }
  }, [activeUser, activeTab]);

  const openPatientDetail = (id) => {
    setSelectedPatientId(id);
    setActiveTab('patients');
  };

  const handleSwitchDemoSector = (nextSectorKey) => {
    setMarketingSectorKey(nextSectorKey);
    const demoData = buildSectorDemoDataset(nextSectorKey);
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
    setSelectedPatientId(null);
    setClinic(demoData.clinic);
    setActiveUser(demoOwner);
  };

  const handleExitDemoAndSignup = () => {
    localStorage.removeItem('fizyo_clinic');
    localStorage.removeItem('fizyo_active_user');
    setClinic(null);
    setActiveUser(null);
    setOpenSignupOnLanding(true);
  };

  // Not logged in -> Show clinic login screen
  if (!clinic) {
    return (
      <>
        <OfflineBanner />
        <Login
          onLogin={(loggedClinic) => {
            setOpenSignupOnLanding(false);
            handleLogin(loggedClinic);
          }}
          initialOpenSignup={openSignupOnLanding}
        />
      </>
    );
  }

  const sector = getClinicSectorConfig(clinic);
  const dynamicMetaMap = {
    dashboard:  { title: 'Dashboard',                   subtitle: `${sector.businessSingular} performansınızın genel görünümü` },
    patients:   { title: sector.clientManagementTitle,  subtitle: sector.clientSubtitle },
    sessions:   { title: 'Seans Takvimi',               subtitle: 'Haftalık takvim üzerinden randevu planlayın' },
    treatments: { title: sector.servicePlural,          subtitle: sector.serviceSubtitle },
    staff:      { title: `${sector.staffPlural} & Ekip`, subtitle: sector.staffSubtitle },
    payments:   { title: 'Ödemeler & Kasa',             subtitle: 'Tahsilat ve finans takibi' },
    reports:    { title: 'İstatistik & Raporlar',       subtitle: 'Grafikler ve performans analizleri' },
    requests:   { title: 'Randevu Talepleri',           subtitle: `${sector.clientPlural}ın online randevu taleplerini onaylayın veya reddedin` },
    settings:   { title: `${sector.businessSingular} Ayarları`, subtitle: `Branş şablonu, logo, çalışma saatleri ve tercihler` },
  };
  const meta = dynamicMetaMap[activeTab] || dynamicMetaMap.dashboard;

  return (
    <div className="flex h-screen overflow-hidden font-[Inter] relative">
      <OfflineBanner />
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(tab) => { setActiveTab(tab); setSelectedPatientId(null); }}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
        onLogout={handleLogout}
        pendingCount={pendingCount}
        clinic={clinic}
        activeUser={activeUser}
        isDark={isDark}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <Header
          title={meta.title}
          subtitle={meta.subtitle}
          clinic={clinic}
          activeUser={activeUser}
          onRefresh={fetchData}
          onMenuClick={() => setMobileOpen(true)}
          onLogout={handleLogout}
          onOpenAnnouncements={() => setShowAnnouncementsModal(true)}
          pendingCount={pendingCount}
          onNavigateToRequests={() => setActiveTab('requests')}
          isDark={isDark}
          onToggleDark={toggleDark}
        />

        <AnnouncementBanner onOpenModal={() => setShowAnnouncementsModal(true)} />

        {clinic?.is_demo_sandbox && (
          <div className="bg-slate-900 text-white px-4 py-2.5 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-[12px] shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-black text-[10px] uppercase tracking-wider">
                Şifresiz Canlı Demo
              </span>
              <span className="text-slate-300 font-medium hidden sm:inline">Sektör Değiştir:</span>
              <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-0.5 sm:pb-0">
                {SECTOR_LIST.map((s) => {
                  const isActiveSec = sector.sectorKey === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleSwitchDemoSector(s.id)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer shrink-0 flex items-center gap-1 ${
                        isActiveSec
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      }`}
                    >
                      <span>{s.icon}</span>
                      <span>{s.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExitDemoAndSignup}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[12px] transition cursor-pointer shadow-sm"
              >
                Kendi Hesabımı 30 Saniyede Ücretsiz Aç →
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium transition cursor-pointer"
              >
                Demodan Çık
              </button>
            </div>
          </div>
        )}

        <main className={`flex-1 overflow-y-auto ${isDark ? 'bg-gray-950' : 'bg-[#f8fafb]'}`}>
          <div className="max-w-[1200px] mx-auto p-4 md:p-8">
            {loading ? (
              <div className="flex items-center justify-center h-64">
                <div className="w-6 h-6 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : (
              <>
                {activeTab === 'dashboard'  && <Dashboard clinic={clinic} patients={patients} sessions={sessions} payments={payments} requests={requests} onPatientClick={openPatientDetail} onNavigateToRequests={() => setActiveTab('requests')} setActiveTab={setActiveTab} />}
                {activeTab === 'patients'   && <Patients clinic={clinic} patients={patients} sessions={sessions} payments={payments} staff={staff} treatments={treatments} selectedPatientId={selectedPatientId} setSelectedPatientId={setSelectedPatientId} refresh={fetchData} />}
                {activeTab === 'treatments' && <Treatments clinic={clinic} treatments={treatments} staff={staff} refresh={fetchData} />}
                {activeTab === 'staff'      && <Staff clinic={clinic} staff={staff} treatments={treatments} refresh={fetchData} />}
                {activeTab === 'sessions'   && <Sessions clinic={clinic} staff={staff} sessions={sessions} requests={requests} patients={patients} treatments={treatments} refresh={fetchData} onPatientClick={openPatientDetail} activeUser={activeUser} />}
                {activeTab === 'payments'   && <Payments clinic={clinic} payments={payments} sessions={sessions} patients={patients} staff={staff} refresh={fetchData} />}
                {activeTab === 'reports'    && <Reports clinic={clinic} patients={patients} sessions={sessions} payments={payments} treatments={treatments} staff={staff} activeUser={activeUser} />}
                {activeTab === 'requests'   && <Requests clinic={clinic} staff={staff} requests={requests} refresh={fetchData} />}
                {activeTab === 'settings'   && <Settings clinic={clinic} onClinicUpdated={handleClinicUpdated} onOpenAnnouncements={() => setShowAnnouncementsModal(true)} />}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Announcements & Changelog Modal */}
      <AnnouncementsModal
        isOpen={showAnnouncementsModal}
        onClose={() => setShowAnnouncementsModal(false)}
      />
    </div>
  );
}

export default App;
