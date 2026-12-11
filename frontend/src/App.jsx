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
import { getTabMeta } from './lib/navigation';
import { isTabEnabled } from './lib/sectorUtils';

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

  // 1. Supabase Realtime Subscription (Yeni talep anında yakala - Sandbox demoda kapalı)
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

  // 2. Arka plan otomatik senkronizasyon (Her 25 saniyede bir sessiz kontrol)
  useEffect(() => {
    if (!clinic?.id || clinic?.is_demo_sandbox) return;

    const pollTimer = setInterval(() => {
      fetchData(false);
    }, 25000);

    return () => clearInterval(pollTimer);
  }, [clinic?.id, clinic?.is_demo_sandbox]);

  const pendingCount = requests.filter(r => r.status === 'bekliyor').length;

  // 3. Yeni talep geldiğinde anında Ses + Toast + Masaüstü Push uyarısı
  useEffect(() => {
    if (lastPendingCountRef.current !== null && pendingCount > lastPendingCountRef.current) {
      // Yeni bir talep eklendi!
      playNotificationSound();

      const latestReq = requests.find(r => r.status === 'bekliyor');
      const patientName = latestReq?.patient?.full_name || 'Bir hasta';

      toast.warning(
        `"${patientName}" online randevu talebinde bulundu!`,
        'Yeni Randevu Talebi!'
      );

      // Masaüstü bildirim
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          const notif = new Notification('Yeni Randevu Talebi!', {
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

  // 4. Onay bekleyen talep varken "Dakikada Bir" Sesli Hatırlatma
  useEffect(() => {
    if (pendingCount === 0) return;

    // Her 60 saniyede bir (1 dakika) personeli uyarmak için ses çal
    const minuteReminder = setInterval(() => {
      playNotificationSound();
    }, 60000);

    return () => clearInterval(minuteReminder);
  }, [pendingCount]);

  // 5. Sekme Başlığı Yanıp Sönme Efekti (Arka plandaki kullanıcı için)
  useEffect(() => {
    if (pendingCount === 0) {
      document.title = 'Fizyotim — Klinik Yönetim Sistemi';
      return;
    }

    let toggle = false;
    const titleBlinker = setInterval(() => {
      document.title = toggle 
        ? `(${pendingCount}) Yeni talep — Fizyotim` 
        : `Onay Bekleyen Talep (${pendingCount}) — Fizyotim`;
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

  // Modül kapatıldıysa o sekmede kalma
  useEffect(() => {
    if (clinic && !isTabEnabled(clinic, activeTab)) setActiveTab('dashboard');
  }, [clinic, activeTab]);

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
  const meta = getTabMeta(clinic, activeTab);

  return (
    <div className="flex h-screen overflow-hidden relative">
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
          <div className={`px-4 md:px-8 py-2 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-[13px] shrink-0 ${isDark ? 'bg-gray-900 border-gray-800 text-gray-300' : 'bg-emerald-50 border-emerald-100 text-gray-700'}`}>
            <div className="flex items-center gap-3 min-w-0">
              <span className="font-medium text-emerald-800 shrink-0">Demo hesabı</span>
              <label className="flex items-center gap-2 min-w-0">
                <span className="text-gray-500 hidden sm:inline shrink-0">Sektör</span>
                <select
                  value={sector.sectorKey}
                  onChange={(e) => handleSwitchDemoSector(e.target.value)}
                  className="h-8 pl-2.5 pr-7 rounded-md border border-emerald-200 bg-white text-[13px] text-gray-800 cursor-pointer"
                >
                  {SECTOR_LIST.map((s) => (
                    <option key={s.id} value={s.id}>{s.shortLabel}</option>
                  ))}
                </select>
              </label>
              <span className="text-gray-500 hidden xl:inline truncate">Örnek verilerle dolaşıyorsunuz; değişiklikler kaydedilmez.</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleLogout}
                className="h-8 px-3 rounded-md text-gray-600 hover:bg-emerald-100/60 transition-colors cursor-pointer"
              >
                Demodan çık
              </button>
              <button
                type="button"
                onClick={handleExitDemoAndSignup}
                className="h-8 px-3.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white font-medium transition-colors cursor-pointer"
              >
                Kendi hesabımı aç
              </button>
            </div>
          </div>
        )}

        <main className={`flex-1 overflow-y-auto ${isDark ? 'bg-gray-950' : 'bg-gray-50'}`}>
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
