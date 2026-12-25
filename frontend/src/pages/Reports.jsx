import { useState, useMemo } from 'react';
import { 
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, 
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, 
  AreaChart, Area 
} from 'recharts';
import { 
  Wallet, Users, CalendarDays, Activity, ArrowUpRight, ArrowDownRight, 
  TrendingUp, UserRound, Award, FileSpreadsheet, CheckCircle2, 
  Clock, AlertTriangle, Filter, Search, UserCheck, Layers,
  ChevronRight
} from 'lucide-react';
import { exportStaffReportToExcel } from '../lib/excelExport';
import { useToast } from '../components/ui/Toast';
import { getClinicSectorConfig, isModuleEnabled } from '../lib/sectorUtils';
import { isBillable } from '../lib/balance';

const COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#ea580c', '#6366f1'];

export default function Reports({ 
  clinic, 
  patients = [], 
  sessions = [], 
  payments = [], 
  treatments = [], 
  staff = [], 
  activeUser 
}) {
  const { toast } = useToast();
  const sector = getClinicSectorConfig(clinic);
  const lc = (t) => (t || '').toLocaleLowerCase('tr-TR');
  const sessLower = lc(sector.sessionSingular);
  const paymentsOn = isModuleEnabled(clinic, 'payments');

  // Görünüm Modu: 'overview' (Genel Analiz) veya 'staff' (Personel Performansı)
  const [activeView, setActiveView] = useState('overview');

  // Dönem Filtresi: 'all', 'this_month', 'last_month', 'last_30_days', 'last_7_days'
  const [dateRange, setDateRange] = useState('all');

  // Personel Sekmesi Filtreleri
  const [selectedStaffFilter, setSelectedStaffFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // --- Tarih Filtreleme Fonksiyonu ---
  const isDateInRange = (dateStr, range) => {
    if (!dateStr || range === 'all') return true;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return true;
    const now = new Date();

    if (range === 'this_month') {
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }
    if (range === 'last_month') {
      const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      return d.getFullYear() === lm.getFullYear() && d.getMonth() === lm.getMonth();
    }
    // Üst sınır bugün: ileri tarihli randevular "son 7 gün"e girmez
    const days = { last_30_days: 30, last_7_days: 7 }[range];
    if (days) {
      const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
      const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      return d >= from && d < to;
    }
    return true;
  };

  // Filtrelenmiş Veriler
  const filteredSessions = useMemo(() => {
    return sessions.filter(s => isDateInRange(s.session_date, dateRange));
  }, [sessions, dateRange]);

  const filteredPayments = useMemo(() => {
    return payments.filter(p => isDateInRange(p.payment_date, dateRange));
  }, [payments, dateRange]);

  const filteredPatients = useMemo(() => {
    return patients.filter(p => isDateInRange(p.created_at, dateRange));
  }, [patients, dateRange]);

  // --- GENEL KLİNİK KPI'LARI ---
  const kpis = useMemo(() => {
    const totalGelir = filteredPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const totalHasta = filteredPatients.length;
    const totalSeans = filteredSessions.length;
    const billable = filteredSessions.filter(isBillable).length;
    
    const now = new Date();
    const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthPrefix = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}`;
    
    let thisMonthRev = 0, lastMonthRev = 0;
    let thisMonthSeans = 0, lastMonthSeans = 0;
    let thisMonthNewPatients = 0, lastMonthNewPatients = 0;

    payments.forEach(p => {
      const ym = p.payment_date?.substring(0, 7);
      if (ym === currentMonthPrefix) thisMonthRev += Number(p.amount);
      if (ym === lastMonthPrefix) lastMonthRev += Number(p.amount);
    });

    sessions.forEach(s => {
      const ym = s.session_date?.substring(0, 7);
      if (ym === currentMonthPrefix) thisMonthSeans++;
      if (ym === lastMonthPrefix) lastMonthSeans++;
    });

    patients.forEach(p => {
      const ym = p.created_at?.substring(0, 7);
      if (ym === currentMonthPrefix) thisMonthNewPatients++;
      if (ym === lastMonthPrefix) lastMonthNewPatients++;
    });

    const getTrend = (curr, prev) => prev === 0 ? (curr > 0 ? 100 : 0) : Math.round(((curr - prev) / prev) * 100);

    return [
      { title: 'Toplam gelir', value: `${totalGelir.toLocaleString('tr-TR')} ₺`, trend: getTrend(thisMonthRev, lastMonthRev), icon: Wallet, color: 'emerald', isFinancial: true },
      { title: `${sector.clientSingular} sayısı`, value: totalHasta, trend: getTrend(thisMonthNewPatients, lastMonthNewPatients), icon: Users, color: 'blue' },
      { title: `Toplam ${sessLower}`, value: totalSeans, trend: getTrend(thisMonthSeans, lastMonthSeans), icon: CalendarDays, color: 'amber' },
      { title: `Ortalama ${sessLower} tutarı`, value: billable > 0 ? (totalGelir / billable).toLocaleString('tr-TR', { maximumFractionDigits: 0 }) + ' ₺' : '0 ₺', trend: null, icon: Activity, color: 'purple', isFinancial: true },
    ].filter((k) => paymentsOn || !k.isFinancial);
  }, [filteredPayments, filteredPatients, filteredSessions, payments, sessions, patients, paymentsOn, sector.clientSingular, sessLower]);

  // --- Aylık Gelir Tablosu ---
  const revenueData = useMemo(() => {
    const months = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('tr-TR', { month: 'short', year: '2-digit' });
      months[key] = { month: label, gelir: 0 };
    }
    payments.forEach(p => {
      const key = p.payment_date?.substring(0, 7);
      if (months[key]) months[key].gelir += Number(p.amount);
    });
    return Object.values(months);
  }, [payments]);

  // --- Haftalık Seans Sayısı ---
  const weeklyData = useMemo(() => {
    // Pazartesi başlayan haftalar; sonuncusu içinde bulunulan hafta
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    return Array.from({ length: 8 }, (_, i) => {
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - (7 - i) * 7);
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
      const count = sessions.filter(s => {
        const d = new Date(`${s.session_date}T00:00:00`);
        return isBillable(s) && d >= start && d < end;
      }).length;
      return { hafta: start.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }), seans: count };
    });
  }, [sessions]);

  // --- Tedavi Dağılımı ---
  const treatmentData = useMemo(() => {
    const map = {};
    filteredSessions.forEach(s => {
      const name = s.treatment?.name || treatments.find(t => t.id === s.treatment_id)?.name || 'Bilinmiyor';
      map[name] = (map[name] || 0) + 1;
    });
    return Object.entries(map).map(([name, value]) => ({ name, value })).sort((a,b) => b.value - a.value);
  }, [filteredSessions, treatments]);

  // --- Aylık Yeni Hasta Artışı ---
  const patientTrend = useMemo(() => {
    const months = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('tr-TR', { month: 'short' });
      months[key] = { ay: label, yeniHasta: 0 };
    }
    patients.forEach(p => {
      const key = p.created_at?.substring(0, 7);
      if (months[key]) months[key].yeniHasta += 1;
    });
    return Object.values(months);
  }, [patients]);

  // ═══════════════════════════════════════════════════════════════════════════
  // PERSONEL BAZLI ANALİZ & KIRILIM (Staff Performance Analysis)
  // ═══════════════════════════════════════════════════════════════════════════

  const staffAnalysis = useMemo(() => {
    // 1. Her bir kayıtlı personel için seansları topla
    const list = staff.map(member => {
      const memberSessions = filteredSessions.filter(s => 
        s.therapist_id === member.id || s.therapist?.id === member.id
      );

      const total = memberSessions.length;
      const completed = memberSessions.filter(s => s.status === 'tamamlandi').length;
      const pending = memberSessions.filter(s => s.status === 'bekliyor').length;
      const postponed = memberSessions.filter(s => s.status === 'ertelendi').length;
      const cancelled = memberSessions.filter(s => s.status === 'iptal').length;
      const noShow = memberSessions.filter(s => s.status === 'gelmedi').length;
      const other = postponed + cancelled + noShow;

      const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;
      const uniquePatients = new Set(memberSessions.map(s => s.patient_id).filter(Boolean)).size;

      // Hangi tedavilerden kaç adet yapmış?
      const treatmentsMap = {};
      let estimatedRevenue = 0;

      memberSessions.forEach(s => {
        const trObj = s.treatment || treatments.find(t => t.id === s.treatment_id);
        const trName = trObj?.name || 'Belirtilmemiş';
        const trPrice = isBillable(s) ? Number(trObj?.price || 0) : 0;

        estimatedRevenue += trPrice;

        if (!treatmentsMap[trName]) {
          treatmentsMap[trName] = {
            treatment_name: trName,
            treatment_id: trObj?.id,
            count: 0,
            completed: 0,
            pending: 0,
            other: 0,
            unit_price: Number(trObj?.price || 0),
            total_price: 0
          };
        }

        treatmentsMap[trName].count += 1;
        treatmentsMap[trName].total_price += trPrice;
        if (s.status === 'tamamlandi') treatmentsMap[trName].completed += 1;
        else if (s.status === 'bekliyor') treatmentsMap[trName].pending += 1;
        else treatmentsMap[trName].other += 1;
      });

      const treatmentBreakdown = Object.values(treatmentsMap).sort((a, b) => b.count - a.count);
      const topTreatment = treatmentBreakdown[0] || null;

      return {
        id: member.id,
        full_name: member.full_name,
        title: member.title || sector.staffTitle,
        role: member.role || 'therapist',
        color: member.color || '#3b82f6',
        total_sessions: total,
        completed_sessions: completed,
        pending_sessions: pending,
        postponed_sessions: postponed,
        cancelled_sessions: cancelled,
        no_show_sessions: noShow,
        other_sessions: other,
        completion_rate: completionRate,
        unique_patients: uniquePatients,
        estimated_revenue: estimatedRevenue,
        treatment_breakdown: treatmentBreakdown,
        top_treatment: topTreatment
      };
    });

    // 2. Terapisti atanmamış seanslar varsa onları da tespit et
    const unassignedSessions = filteredSessions.filter(s => {
      const sId = s.therapist_id || s.therapist?.id;
      return !sId || !staff.some(m => m.id === sId);
    });

    if (unassignedSessions.length > 0) {
      const total = unassignedSessions.length;
      const completed = unassignedSessions.filter(s => s.status === 'tamamlandi').length;
      const pending = unassignedSessions.filter(s => s.status === 'bekliyor').length;
      const other = total - (completed + pending);

      const treatmentsMap = {};
      let estimatedRevenue = 0;
      unassignedSessions.forEach(s => {
        const trObj = s.treatment || treatments.find(t => t.id === s.treatment_id);
        const trName = trObj?.name || 'Belirtilmemiş';
        const trPrice = isBillable(s) ? Number(trObj?.price || 0) : 0;
        estimatedRevenue += trPrice;

        if (!treatmentsMap[trName]) {
          treatmentsMap[trName] = {
            treatment_name: trName,
            treatment_id: trObj?.id,
            count: 0,
            completed: 0,
            pending: 0,
            other: 0,
            unit_price: Number(trObj?.price || 0),
            total_price: 0
          };
        }
        treatmentsMap[trName].count += 1;
        treatmentsMap[trName].total_price += trPrice;
        if (s.status === 'tamamlandi') treatmentsMap[trName].completed += 1;
        else if (s.status === 'bekliyor') treatmentsMap[trName].pending += 1;
        else treatmentsMap[trName].other += 1;
      });

      list.push({
        id: 'unassigned',
        full_name: 'Atanmamış',
        title: `${sector.staffSingular} seçilmemiş`,
        role: 'unassigned',
        color: '#94a3b8',
        total_sessions: total,
        completed_sessions: completed,
        pending_sessions: pending,
        postponed_sessions: 0,
        cancelled_sessions: 0,
        no_show_sessions: 0,
        other_sessions: other,
        completion_rate: total > 0 ? Math.round((completed / total) * 100) : 0,
        unique_patients: new Set(unassignedSessions.map(s => s.patient_id).filter(Boolean)).size,
        estimated_revenue: estimatedRevenue,
        treatment_breakdown: Object.values(treatmentsMap).sort((a, b) => b.count - a.count),
        top_treatment: Object.values(treatmentsMap).sort((a, b) => b.count - a.count)[0] || null
      });
    }

    // Toplam seans sayısına göre sırala
    return list.sort((a, b) => b.total_sessions - a.total_sessions);
  }, [filteredSessions, staff, treatments]);

  // Grafik Verisi: Personel Seans Karşılaştırma Çubuk Grafiği (Stacked Bar)
  const staffChartData = useMemo(() => {
    return staffAnalysis.map(member => ({
      name: member.full_name.split(' ')[0] + (member.full_name.split(' ')[1] ? ` ${member.full_name.split(' ')[1][0]}.` : ''),
      fullName: member.full_name,
      Tamamlandı: member.completed_sessions,
      Bekliyor: member.pending_sessions,
      Diğer: member.other_sessions,
      Toplam: member.total_sessions,
      color: member.color
    }));
  }, [staffAnalysis]);

  // Pasta Grafik Verisi: Personeller Arası Seans Payı
  const staffPieData = useMemo(() => {
    return staffAnalysis
      .filter(m => m.total_sessions > 0)
      .map((member, idx) => ({
        name: member.full_name,
        value: member.total_sessions,
        color: member.color || COLORS[idx % COLORS.length]
      }));
  }, [staffAnalysis]);

  // Düz Tablo Verisi (Hangi personel, hangi seanstan kaç adet yapmış)
  const flattenedTreatmentRows = useMemo(() => {
    const rows = [];
    staffAnalysis.forEach(member => {
      // Eğer belirli bir personel filtresi seçilmişse sadece onu al
      if (selectedStaffFilter !== 'all' && member.id !== selectedStaffFilter) {
        return;
      }

      if (member.treatment_breakdown.length === 0) {
        rows.push({
          staff_id: member.id,
          staff_name: member.full_name,
          staff_title: member.title,
          staff_color: member.color,
          treatment_name: 'Kayıt yok',
          total_sessions: 0,
          percentage: 0,
          completed_sessions: 0,
          pending_sessions: 0,
          cancelled_or_postponed: 0,
          estimated_revenue: 0,
          is_empty: true
        });
      } else {
        member.treatment_breakdown.forEach(tr => {
          const percentage = member.total_sessions > 0 
            ? Math.round((tr.count / member.total_sessions) * 100) 
            : 0;

          rows.push({
            staff_id: member.id,
            staff_name: member.full_name,
            staff_title: member.title,
            staff_color: member.color,
            treatment_name: tr.treatment_name,
            total_sessions: tr.count,
            percentage,
            completed_sessions: tr.completed,
            pending_sessions: tr.pending,
            cancelled_or_postponed: tr.other,
            estimated_revenue: tr.total_price,
            unit_price: tr.unit_price,
            is_empty: false
          });
        });
      }
    });

    // Arama filtresi uygula (Personel adı veya tedavi adı)
    if (!searchQuery.trim()) return rows;
    const q = searchQuery.toLowerCase().trim();
    return rows.filter(r => 
      r.staff_name.toLowerCase().includes(q) || 
      r.treatment_name.toLowerCase().includes(q) ||
      r.staff_title.toLowerCase().includes(q)
    );
  }, [staffAnalysis, selectedStaffFilter, searchQuery]);

  // Excel'e Aktar
  const handleExportStaffExcel = () => {
    const success = exportStaffReportToExcel(flattenedTreatmentRows, sector);
    if (success) {
      toast.success('Rapor CSV olarak indirildi.');
    } else {
      toast.error('Dışa aktarılacak kayıt yok.');
    }
  };

  const CustomTooltip = ({ active, payload, label, prefix = '' }) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-gray-900 text-white text-[12px] px-3.5 py-2.5 rounded-xl shadow-xl border border-gray-700">
          <p className="font-bold text-gray-200 mb-1.5">{label}</p>
          {payload.map((entry, idx) => (
            <p key={idx} className="text-xs flex items-center justify-between gap-4 py-0.5" style={{ color: entry.color || '#fff' }}>
              <span>{entry.name}:</span>
              <span className="font-bold">{prefix}{entry.value.toLocaleString('tr-TR')}</span>
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-6 pb-20 animate-in fade-in duration-300">
      
      {/* ─── Üst Başlık, Görünüm Sekmeleri ve Dönem Filtresi ─── */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-2xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <Activity className="text-blue-600" size={22} />
            Raporlar
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Gelir, doluluk ve ekip dağılımı
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          {/* Görünüm Geçiş Butonları */}
          <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs font-semibold">
            <button
              onClick={() => setActiveView('overview')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                activeView === 'overview'
                  ? 'bg-white text-slate-900 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TrendingUp size={14} />
              Genel
            </button>
            <button
              onClick={() => setActiveView('staff')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                activeView === 'staff'
                  ? 'bg-white text-blue-600 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserRound size={14} />
              Ekip
            </button>
          </div>

          {/* Tarih / Dönem Seçici */}
          <div className="relative">
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
              className="appearance-none bg-white border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl pl-3 pr-8 py-2 hover:border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">Tüm zamanlar</option>
              <option value="this_month">Bu ay</option>
              <option value="last_month">Geçen ay</option>
              <option value="last_30_days">Son 30 gün</option>
              <option value="last_7_days">Son 7 gün</option>
            </select>
            <Filter size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      {/* 1. GÖRÜNÜM: GENEL KLİNİK ANALİZİ */}
      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      {activeView === 'overview' && (
        <div className="space-y-6">
          {/* Genel KPIs Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {kpis.map((kpi, i) => {
              const Icon = kpi.icon;
              const isPositive = kpi.trend > 0;
              const isNeutral = kpi.trend === 0;
              
              return (
                <div key={i} className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs relative overflow-hidden group">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-[12px] font-semibold text-slate-500 mb-1">{kpi.title}</p>
                      <h4 className="text-2xl font-black text-slate-900">{kpi.value}</h4>
                      
                      {kpi.trend !== null && (
                        <div className={`flex items-center gap-1 mt-2 text-[11px] font-bold ${isPositive ? 'text-emerald-600' : isNeutral ? 'text-slate-400' : 'text-rose-500'}`}>
                          {isPositive ? <ArrowUpRight size={13} /> : isNeutral ? <TrendingUp size={13} /> : <ArrowDownRight size={13} />}
                          <span>{isNeutral ? 'Değişim yok' : `%${Math.abs(kpi.trend)}`}</span>
                          <span className="text-slate-400 ml-1 font-medium">bu ay</span>
                        </div>
                      )}
                    </div>
                    <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700">
                      <Icon size={18} strokeWidth={2} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Monthly Revenue */}
            {paymentsOn && (
            <ChartCard title="Aylık gelir" subtitle="Son 6 ay">
              <ResponsiveContainer width="100%" height={260}>
                <AreaChart data={revenueData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorGelir" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.25}/>
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(v) => v > 1000 ? `${v/1000}k` : v} />
                  <Tooltip content={<CustomTooltip prefix="₺" />} cursor={{ stroke: '#10b981', strokeWidth: 1, strokeDasharray: '4 4' }} />
                  <Area type="monotone" dataKey="gelir" stroke="#10b981" strokeWidth={2.5} fillOpacity={1} fill="url(#colorGelir)" />
                </AreaChart>
              </ResponsiveContainer>
            </ChartCard>
            )}

            {/* Weekly Sessions */}
            <ChartCard title={`Haftalık ${sessLower} sayısı`} subtitle="Son 8 hafta">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={weeklyData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="hafta" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip prefix="" />} cursor={{ fill: '#f8fafc' }} />
                  <Bar dataKey="seans" name={sector.sessionSingular} fill="#3b82f6" radius={[4, 4, 0, 0]} maxBarSize={40} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Treatment Distribution */}
            <ChartCard title={`${sector.serviceSingular} dağılımı`} subtitle="En çok tercih edilenler">
              <ResponsiveContainer width="100%" height={260}>
                <PieChart>
                  <Pie 
                    data={treatmentData} cx="50%" cy="50%" 
                    innerRadius={60} outerRadius={90} 
                    paddingAngle={3} dataKey="value" 
                    label={({ name, percent }) => `${name} (%${(percent * 100).toFixed(0)})`} 
                    labelLine={{ stroke: '#cbd5e1', strokeWidth: 1 }} 
                    fontSize={10}
                  >
                    {treatmentData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} stroke="transparent" />)}
                  </Pie>
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                </PieChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Patient Trend */}
            <ChartCard title={`Yeni kayıt: ${lc(sector.clientPlural)}`} subtitle="Aylık">
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={patientTrend} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="ay" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip prefix="" />} cursor={{ stroke: '#8b5cf6', strokeWidth: 1, strokeDasharray: '4 4' }} />
                  <Line type="monotone" dataKey="yeniHasta" name="Yeni kayıt" stroke="#8b5cf6" strokeWidth={2.5} dot={{ r: 4, strokeWidth: 2, fill: '#fff' }} activeDot={{ r: 6 }} />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      {/* 2. GÖRÜNÜM: PERSONEL PERFORMANS & SEANS/TEDAVİ RAPORU */}
      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      {activeView === 'staff' && (
        <div className="space-y-6">

          {/* Personel Genel İstatistik Şeridi */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[12px] font-semibold text-slate-500 mb-1">Ekip</p>
                  <h4 className="text-2xl font-black text-slate-900">{staff.length} kişi</h4>
                  <p className="text-[11px] text-slate-500 mt-1.5 font-medium">Kayıtlı ekip üyeleri</p>
                </div>
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <UserCheck size={18} />
                </div>
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[12px] font-semibold text-slate-500 mb-1">Atanmış {sessLower}</p>
                  <h4 className="text-2xl font-black text-slate-900">
                    {staffAnalysis.filter(s => s.id !== 'unassigned').reduce((sum, s) => sum + s.total_sessions, 0)}
                  </h4>
                  <p className="text-[11px] text-emerald-600 font-semibold mt-1.5">
                    {filteredSessions.length > 0 
                      ? `%${Math.round((staffAnalysis.filter(s => s.id !== 'unassigned').reduce((sum, s) => sum + s.total_sessions, 0) / filteredSessions.length) * 100)} atama oranı`
                      : '-'}
                  </p>
                </div>
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <CalendarDays size={18} />
                </div>
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[12px] font-semibold text-slate-500 mb-1">Tamamlanan</p>
                  <h4 className="text-2xl font-black text-slate-900">
                    {staffAnalysis.reduce((sum, s) => sum + s.completed_sessions, 0)}
                  </h4>
                  <p className="text-[11px] text-blue-600 font-semibold mt-1.5">
                    {filteredSessions.length > 0
                      ? `%${Math.round((staffAnalysis.reduce((sum, s) => sum + s.completed_sessions, 0) / filteredSessions.length) * 100)} tamamlanma oranı`
                      : '%0'}
                  </p>
                </div>
                <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                  <CheckCircle2 size={18} />
                </div>
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[12px] font-semibold text-slate-500 mb-1">En yoğun</p>
                  <h4 className="text-base font-bold text-slate-900 truncate max-w-[160px]">
                    {staffAnalysis[0]?.total_sessions > 0 ? staffAnalysis[0].full_name : 'Veri yok'}
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-1.5 font-medium">
                    {staffAnalysis[0]?.total_sessions > 0 
                      ? `${staffAnalysis[0].total_sessions} kayıt${staffAnalysis[0].top_treatment?.treatment_name ? ` · ${staffAnalysis[0].top_treatment.treatment_name}` : ''}`
                      : 'Kayıt bulunamadı'}
                  </p>
                </div>
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                  <Award size={18} />
                </div>
              </div>
            </div>
          </div>

          {/* ─── Grafikler: Karşılaştırmalı Çubuk & Pay Pastası ─── */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Personel Seans Karşılaştırma Grafiği (2 Kolon) */}
            <div className="lg:col-span-2">
              <ChartCard 
                title={`Ekibe göre ${sessLower} dağılımı`} 
                subtitle="Tamamlanan, bekleyen ve diğer"
              >
                <div className="flex items-center gap-4 text-xs font-medium text-slate-600 mb-3">
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs bg-emerald-500 inline-block" /> Tamamlandı
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs bg-blue-500 inline-block" /> Bekliyor
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs bg-slate-400 inline-block" /> Ertelendi / İptal
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={staffChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} axisLine={false} tickLine={false} />
                    <Tooltip content={<CustomTooltip />} cursor={{ fill: '#f8fafc' }} />
                    <Bar dataKey="Tamamlandı" stackId="a" fill="#10b981" />
                    <Bar dataKey="Bekliyor" stackId="a" fill="#3b82f6" />
                    <Bar dataKey="Diğer" stackId="a" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
            </div>

            {/* Seans Payı Pastası (1 Kolon) */}
            <div className="lg:col-span-1">
              <ChartCard 
                title="Ekip payı (%)" 
                subtitle="Toplam kayıtların kişilere göre dağılımı"
              >
                {staffPieData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={260}>
                    <PieChart>
                      <Pie 
                        data={staffPieData} cx="50%" cy="50%" 
                        innerRadius={55} outerRadius={85} 
                        paddingAngle={3} dataKey="value" 
                        label={({ name, percent }) => `${name.split(' ')[0]} (%${(percent * 100).toFixed(0)})`} 
                        labelLine={{ stroke: '#cbd5e1', strokeWidth: 1 }} 
                        fontSize={10}
                      >
                        {staffPieData.map((entry, i) => (
                          <Cell key={i} fill={entry.color} stroke="transparent" />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ fontSize: 12, borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-[260px] flex flex-col items-center justify-center text-slate-400 text-xs">
                    <Layers size={32} className="opacity-40 mb-2" />
                    Seçilen dönemde kayıt yok
                  </div>
                )}
              </ChartCard>
            </div>
          </div>

          {/* ─── Personel Özet Kartları Grid ─── */}
          <div>
            <div className="flex items-center justify-between mb-3.5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <UserRound size={16} className="text-blue-600" />
                {sector.staffPlural}
              </h3>
              <span className="text-xs text-slate-500 font-medium">{staffAnalysis.length} kişi</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {staffAnalysis.map((member) => {
                const isSelected = selectedStaffFilter === member.id;

                return (
                  <div 
                    key={member.id}
                    onClick={() => setSelectedStaffFilter(isSelected ? 'all' : member.id)}
                    className={`bg-white rounded-xl border transition-all p-5 cursor-pointer shadow-2xs relative overflow-hidden ${
                      isSelected 
                        ? 'border-blue-500 ring-2 ring-blue-500/20 shadow-md' 
                        : 'border-slate-200 hover:border-slate-300 hover:shadow-xs'
                    }`}
                  >
                    {/* Üst Kısım: Avatar + İsim + Rol */}
                    <div className="flex items-center justify-between gap-3 mb-4">
                      <div className="flex items-center gap-3">
                        <div 
                          className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-black text-sm shadow-xs shrink-0"
                          style={{ backgroundColor: member.color || '#3b82f6' }}
                        >
                          {member.full_name.split(' ').map(n => n[0]).slice(0, 2).join('')}
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-slate-900 truncate">{member.full_name}</h4>
                          <p className="text-xs text-slate-500 truncate">{member.title}</p>
                        </div>
                      </div>

                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md  tracking-wider shrink-0 ${
                        member.role === 'admin' 
                          ? 'bg-purple-100 text-purple-700'
                          : member.role === 'secretary'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-blue-100 text-blue-700'
                      }`}>
                        {member.role === 'admin' ? 'Yönetici' : member.role === 'secretary' ? 'Danışma' : sector.staffSingular}
                      </span>
                    </div>

                    {/* Ana Metrikler: Toplam Seans ve Tamamlanma Yüzdesi */}
                    <div className="grid grid-cols-2 gap-3 py-3 border-y border-slate-100 mb-3">
                      <div>
                        <span className="text-[11px] text-slate-500 font-medium block">Toplam</span>
                        <span className="text-xl font-black text-slate-900">{member.total_sessions}</span>
                        <span className="text-[10px] text-slate-500 ml-1">{sessLower}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 font-medium block">Tamamlanma</span>
                        <span className="text-xl font-black text-emerald-600">%{member.completion_rate}</span>
                        <span className="text-[10px] text-slate-500 ml-1">({member.completed_sessions})</span>
                      </div>
                    </div>

                    {/* Mini Durum Dağılım Rozetleri */}
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] mb-3">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200/60 flex items-center gap-1">
                        <CheckCircle2 size={11} /> {member.completed_sessions} tamamlandı
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-semibold border border-blue-200/60 flex items-center gap-1">
                        <Clock size={11} /> {member.pending_sessions} bekliyor
                      </span>
                      {member.other_sessions > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold border border-slate-200/60 flex items-center gap-1">
                          <AlertTriangle size={11} /> {member.other_sessions} diğer
                        </span>
                      )}
                    </div>

                    {/* En Çok Yaptığı Tedavi Türü */}
                    <div className="bg-slate-50 rounded-lg p-2.5 text-xs flex items-center justify-between border border-slate-100">
                      <div className="min-w-0 pr-2">
                        <span className="text-[10px] tracking-wider text-slate-500 font-bold block">
                          En çok: {lc(sector.serviceSingular)}
                        </span>
                        <span className="font-semibold text-slate-800 truncate block">
                          {member.top_treatment ? member.top_treatment.treatment_name : 'Kayıt yok'}
                        </span>
                      </div>
                      {member.top_treatment && (
                        <span className="text-[11px] font-bold text-blue-600 bg-white px-2 py-0.5 rounded-md border border-slate-200 shadow-2xs shrink-0">
                          {member.top_treatment.count} kayıt
                        </span>
                      )}
                    </div>

                    {/* Alt Çizgi & Buton */}
                    <div className="mt-3 pt-2 flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium">
                        Farklı {lc(sector.clientSingular)}: <strong className="text-slate-800">{member.unique_patients}</strong>
                      </span>
                      <button 
                        type="button" 
                        className={`text-xs font-bold flex items-center gap-1 ${
                          isSelected ? 'text-blue-600' : 'text-slate-600 group-hover:text-blue-600'
                        }`}
                      >
                        {isSelected ? 'Seçimi kaldır' : 'Ayrıntı'}
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* ─── Detaylı Tedavi Dağılım Tablosu (Kullanıcının İstediği Temel Özellik) ─── */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
            {/* Tablo Üst Başlık & Araç Çubuğu */}
            <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/50 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Layers size={16} className="text-blue-600" />
                  {sector.staffSingular} ve {lc(sector.serviceSingular)} dağılımı
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kişi bazında kayıt sayıları ve durumları
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
                {/* Personel Filtresi Çipleri */}
                <select
                  value={selectedStaffFilter}
                  onChange={(e) => setSelectedStaffFilter(e.target.value)}
                  className="bg-white border border-slate-200 text-slate-700 text-xs font-semibold rounded-lg px-2.5 py-1.5 hover:border-slate-300 focus:outline-hidden"
                >
                  <option value="all">Herkes ({staffAnalysis.length})</option>
                  {staffAnalysis.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} ({s.total_sessions})
                    </option>
                  ))}
                </select>

                {/* Arama */}
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Ara..."
                    className="bg-white border border-slate-200 text-slate-700 text-xs rounded-lg pl-8 pr-3 py-1.5 focus:outline-hidden focus:ring-2 focus:ring-blue-500 w-44"
                  />
                </div>

                {/* Excel'e Aktar Butonu */}
                <button
                  onClick={handleExportStaffExcel}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-2xs"
                >
                  <FileSpreadsheet size={13} />
                  Excel'e aktar
                </button>
              </div>
            </div>

            {/* Tablo Gövdesi */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-[11px] tracking-wider text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-bold">{sector.staffSingular}</th>
                    <th className="py-3 px-4 font-bold">{sector.serviceSingular}</th>
                    <th className="py-3 px-4 font-bold text-center">Adet</th>
                    <th className="py-3 px-4 font-bold">Kişi içi pay</th>
                    <th className="py-3 px-4 font-bold text-center">Durum</th>
                    <th className="py-3 px-4 font-bold text-right">Tahmini tutar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {flattenedTreatmentRows.length > 0 ? (
                    flattenedTreatmentRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                        {/* Personel Bilgisi */}
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <div 
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-white font-bold text-xs shrink-0"
                              style={{ backgroundColor: row.staff_color || '#3b82f6' }}
                            >
                              {row.staff_name.split(' ').map(n => n[0]).slice(0, 2).join('')}
                            </div>
                            <div>
                              <div className="font-bold text-slate-900">{row.staff_name}</div>
                              <div className="text-[10px] text-slate-500">{row.staff_title}</div>
                            </div>
                          </div>
                        </td>

                        {/* Tedavi Adı */}
                        <td className="py-3 px-4">
                          <span className="font-semibold text-slate-800">
                            {row.treatment_name}
                          </span>
                        </td>

                        {/* Toplam Seans Adedi */}
                        <td className="py-3 px-4 text-center">
                          <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full bg-slate-100 font-bold text-slate-900 text-xs">
                            {row.total_sessions}
                          </span>
                        </td>

                        {/* Personel İçi Yüzde Dağılımı */}
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 min-w-[120px]">
                            <div className="flex-1 bg-slate-100 h-2 rounded-full overflow-hidden">
                              <div 
                                className="bg-blue-600 h-full rounded-full transition-all"
                                style={{ width: `${Math.min(row.percentage, 100)}%` }}
                              />
                            </div>
                            <span className="text-[11px] font-bold text-slate-700 w-9 text-right">
                              %{row.percentage}
                            </span>
                          </div>
                        </td>

                        {/* Durum Dağılımı */}
                        <td className="py-3 px-4 text-center">
                          <div className="inline-flex items-center gap-1.5 text-[10px]">
                            <span className="px-1.5 py-0.5 rounded-sm bg-emerald-50 text-emerald-700 font-bold" title="Tamamlanan">
                              ✓ {row.completed_sessions}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-sm bg-blue-50 text-blue-700 font-bold" title="Bekleyen">
                              ● {row.pending_sessions}
                            </span>
                            {row.cancelled_or_postponed > 0 && (
                              <span className="px-1.5 py-0.5 rounded-sm bg-slate-100 text-slate-600 font-bold" title="Ertelenen veya iptal">
                                {row.cancelled_or_postponed}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Tahmini Değer */}
                        <td className="py-3 px-4 text-right">
                          <span className="font-bold text-slate-900">
                            {row.estimated_revenue > 0 
                              ? `${row.estimated_revenue.toLocaleString('tr-TR')} ₺` 
                              : '-'}
                          </span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        Sonuç bulunamadı.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Tablo Alt Bilgi */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 text-slate-500 text-[11px] flex items-center justify-between">
              <span>Toplam <strong>{flattenedTreatmentRows.length}</strong> satır</span>
              <span>{clinic?.name || ''}</span>
            </div>
          </div>

        </div>
      )}

    </div>
  );
}

function ChartCard({ title, subtitle, children }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col hover:shadow-xs transition-shadow">
      <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
        <div>
          <h3 className="text-[14px] font-bold text-slate-900">{title}</h3>
          {subtitle && <p className="text-[11px] font-medium text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
      </div>
      <div className="p-5 flex-1">
        {children}
      </div>
    </div>
  );
}
