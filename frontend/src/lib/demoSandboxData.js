import { SECTOR_PRESETS } from './sectorUtils';

function formatLocalYMD(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentWeekMonday() {
  const now = new Date();
  const day = now.getDay(); // 0=Sun, 1=Mon...
  const diff = day === 0 ? -6 : 1 - day;
  const mon = new Date(now);
  mon.setDate(now.getDate() + diff);
  mon.setHours(0, 0, 0, 0);
  return mon;
}

const SECTOR_DEMO_PROFILES = {
  fizyoterapi: {
    clinicName: 'Örnek Fizyoterapi Merkezi',
    ownerName: 'Uzm. Fzt. Selin Kaya',
    staff: [
      { full_name: 'Uzm. Fzt. Selin Kaya', role: 'admin', title: 'Baş Fizyoterapist', color: '#059669' },
      { full_name: 'Fzt. Mehmet Demir', role: 'therapist', title: 'Manuel Terapist', color: '#2563eb' },
      { full_name: 'Fzt. Elif Aksoy', role: 'therapist', title: 'Klinik Pilates Uzmanı', color: '#7c3aed' }
    ],
    clients: [
      { full_name: 'Ahmet Yılmaz', phone: '05324101122', age: 42, gender: 'Erkek', complaint: 'Bel / Fıtık (L4-L5 Disk Hernisi)', total_sessions: 10, clinical: { vas_pain: 3, pain_location: 'L4-L5 Lomber Bölge', rom_notes: 'Fleksiyon 75° açıldı, sabah tutukluğu azaldı' } },
      { full_name: 'Zeynep Karaca', phone: '05335123344', age: 29, gender: 'Kadın', complaint: 'Postür & Skolyoz (3D Schroth)', total_sessions: 12, clinical: { vas_pain: 2, pain_location: 'Torakal Eğrilik', rom_notes: 'Rotasyonel solunum egzersizi verildi' } },
      { full_name: 'Murat Özkan', phone: '05446205566', age: 35, gender: 'Erkek', complaint: 'Diz & Menisküs (ACL Cerrahi Sonrası)', total_sessions: 10, clinical: { vas_pain: 4, pain_location: 'Sağ Diz Ön Çapraz Bağ', rom_notes: 'Quadriceps izometrik + kapalı kinetik zincir' } },
      { full_name: 'Ayşe Demirci', phone: '05357807788', age: 51, gender: 'Kadın', complaint: 'Omuz / Kol (Donuk Omuz)', total_sessions: 8, clinical: { vas_pain: 5, pain_location: 'Sol Omuz Kapsül', rom_notes: 'Abduksiyon 110°' } },
      { full_name: 'Caner Aydın', phone: '05059102233', age: 38, gender: 'Erkek', complaint: 'Boyun Ağrısı & Servikal Düzleşme', total_sessions: 8, clinical: { vas_pain: 2, pain_location: 'C5-C6 Servikal', rom_notes: 'Kuru iğneleme + mobilizasyon uygulandı' } },
      { full_name: 'Selma Arslan', phone: '05362229900', age: 46, gender: 'Kadın', complaint: 'Topuk Dikeni & Plantar Fasiit', total_sessions: 6, clinical: { vas_pain: 3, pain_location: 'Sağ Kalkaneus', rom_notes: 'Germe protokolü devam ediyor' } }
    ]
  },
  diyetisyen: {
    clinicName: 'Örnek Beslenme ve Diyet Ofisi',
    ownerName: 'Uzm. Dyt. Ceren Yıldırım',
    staff: [
      { full_name: 'Uzm. Dyt. Ceren Yıldırım', role: 'admin', title: 'Baş Diyetisyen', color: '#0d9488' },
      { full_name: 'Dyt. Burak Şahin', role: 'therapist', title: 'Sporcu Diyetisyeni', color: '#2563eb' },
      { full_name: 'Dyt. Melis Koç', role: 'therapist', title: 'Fonksiyonel Beslenme', color: '#db2777' }
    ],
    clients: [
      { full_name: 'Seda Nur Yalçın', phone: '05324101122', age: 31, gender: 'Kadın', complaint: 'Kilo Kontrolü & İnsülin Direnci (-8 kg hedef)', total_sessions: 8, clinical: { height: '166', weight: '74.2', target_weight: '66', body_fat: '31.4', diet_notes: 'Günde 2.5L su tüketimi, akşam karbonhidrat azaltıldı' } },
      { full_name: 'Emre Kılıç', phone: '05335123344', age: 27, gender: 'Erkek', complaint: 'Sporcu Beslenmesi & Kas Kütlesi Artışı', total_sessions: 10, clinical: { height: '182', weight: '81.5', target_weight: '85', body_fat: '14.2', diet_notes: 'Antrenman sonrası 35g protein protokolü' } },
      { full_name: 'Gülşen Tekin', phone: '05446205566', age: 34, gender: 'Kadın', complaint: 'Gebelik & Emzirme Dönemi Beslenmesi', total_sessions: 6, clinical: { height: '163', weight: '65.0', target_weight: '62', body_fat: '26.5', diet_notes: 'Demir ve folat dengeli ara öğün listesi' } },
      { full_name: 'Hakan Polat', phone: '05357807788', age: 45, gender: 'Erkek', complaint: 'Tip-2 Diyabet & Kolesterol Diyeti', total_sessions: 8, clinical: { height: '175', weight: '92.4', target_weight: '80', body_fat: '29.8', diet_notes: 'Düşük glisemik indeks programı' } },
      { full_name: 'Deniz Soylu', phone: '05059102233', age: 25, gender: 'Kadın', complaint: 'Eliminasyon & Mikrobiyota Programı', total_sessions: 6, clinical: { height: '170', weight: '61.8', target_weight: '60', body_fat: '22.0', diet_notes: 'Laktozsuz & glutensiz 3. hafta kontrolü' } }
    ]
  },
  pilates: {
    clinicName: 'Örnek Pilates Stüdyosu',
    ownerName: 'Baş Eğitmen Ece Arıkan',
    staff: [
      { full_name: 'Ece Arıkan', role: 'admin', title: 'Baş Eğitmen (Reformer)', color: '#7c3aed' },
      { full_name: 'Merve Çelik', role: 'therapist', title: 'Cadillac & Mat Eğitmeni', color: '#059669' },
      { full_name: 'Kaan Doğan', role: 'therapist', title: 'Fonksiyonel & Postür', color: '#ea580c' }
    ],
    clients: [
      { full_name: 'Pelin Su Özdemir', phone: '05324101122', age: 28, gender: 'Kadın', complaint: 'Birebir (1:1) Reformer & Sıkılaşma', total_sessions: 12 },
      { full_name: 'Nazlı & Sinem (Düet)', phone: '05335123344', age: 32, gender: 'Kadın', complaint: 'Düet Reformer Dersi Paketi', total_sessions: 8 },
      { full_name: 'Bora Çetin', phone: '05446205566', age: 39, gender: 'Erkek', complaint: 'Masa Başı Postür & Core Güçlendirme', total_sessions: 10 },
      { full_name: 'Derya Korkmaz', phone: '05357807788', age: 30, gender: 'Kadın', complaint: 'Hamile (Prenatal) Pilatesi 24. Hafta', total_sessions: 8 },
      { full_name: 'İrem Yıldız', phone: '05059102233', age: 24, gender: 'Kadın', complaint: 'Tower & Esneklik Serisi', total_sessions: 12 }
    ]
  },
  psikoloji: {
    clinicName: 'Örnek Psikoloji Merkezi',
    ownerName: 'Uzm. Kl. Psk. Deniz Erdem',
    staff: [
      { full_name: 'Uzm. Kl. Psk. Deniz Erdem', role: 'admin', title: 'Klinik Psikolog (BDT)', color: '#4f46e5' },
      { full_name: 'Uzm. Psk. Başak Güler', role: 'therapist', title: 'Çift & Aile Terapisti', color: '#0d9488' },
      { full_name: 'Psk. Onur Yavuz', role: 'therapist', title: 'Çocuk & Ergen Uzmanı', color: '#e11d48' }
    ],
    clients: [
      { full_name: 'M. K. (Bireysel Danışan)', phone: '05324101122', age: 33, gender: 'Kadın', complaint: 'Kaygı Yönetimi & BDT Süreci', total_sessions: 8 },
      { full_name: 'A. T. & E. T. (Çift)', phone: '05335123344', age: 37, gender: 'Diğer', complaint: 'Çift İletişimi & İlişki Terapisi', total_sessions: 6 },
      { full_name: 'E. S. (Ergen Danışmanlığı)', phone: '05446205566', age: 16, gender: 'Erkek', complaint: 'Sınav Kaygısı & Odaklanma', total_sessions: 8 },
      { full_name: 'N. B. (Online Terapi)', phone: '05357807788', age: 29, gender: 'Kadın', complaint: 'Online Şema Terapi Seansı', total_sessions: 10 }
    ]
  },
  berber: {
    clinicName: 'Örnek Erkek Kuaförü',
    ownerName: 'Usta Kerem Yılmaz',
    staff: [
      { full_name: 'Kerem Usta (Koltuk 1)', role: 'admin', title: 'Salon Sahibi / Baş Usta', color: '#0f172a' },
      { full_name: 'Emrah Usta (Koltuk 2)', role: 'therapist', title: 'Fade & Sakal Uzmanı', color: '#d97706' },
      { full_name: 'Barış (Koltuk 3)', role: 'therapist', title: 'Saç Tasarım & Bakım', color: '#059669' }
    ],
    clients: [
      { full_name: 'Burak Özçelik', phone: '05324101122', age: 28, gender: 'Erkek', complaint: 'Skin Fade Saç + Sıcak Havlu Sakal Tıraşı', total_sessions: 6 },
      { full_name: 'Serkan Acar (Damat Paketi)', phone: '05335123344', age: 31, gender: 'Erkek', complaint: 'VIP Damat Tıraşı + Cilt Bakımı & Keratin', total_sessions: 2 },
      { full_name: 'Oğuzhan Demir', phone: '05446205566', age: 24, gender: 'Erkek', complaint: 'Saç & Sakal Komple Bakım', total_sessions: 6 },
      { full_name: 'Tolga Şen', phone: '05357807788', age: 36, gender: 'Erkek', complaint: 'Buharlı Cilt Bakımı & Siyah Maske', total_sessions: 4 },
      { full_name: 'Mert Can Kaya', phone: '05059102233', age: 22, gender: 'Erkek', complaint: 'Anatomik Saç Kesimi (Yanlar 0.5)', total_sessions: 6 }
    ]
  },
  kort: {
    clinicName: 'Örnek Merkez Tenis Kulübü',
    ownerName: 'Deniz Kaya',
    staff: [
      { full_name: 'Kort 1 (Toprak)', role: 'admin', title: 'Açık kort', color: '#b7793f' },
      { full_name: 'Kort 2 (Sert zemin)', role: 'therapist', title: 'Kapalı kort', color: '#4b7a9c' },
      { full_name: 'Padel kortu', role: 'therapist', title: 'Kapalı kort', color: '#386e5e' }
    ],
    clients: [
      { full_name: 'Can Erdem', phone: '05324101122', age: 34, gender: 'Erkek', complaint: 'Tekler', total_sessions: 4 },
      { full_name: 'Ebru Sezer', phone: '05335123344', age: 41, gender: 'Kadın', complaint: 'Özel ders', total_sessions: 8 },
      { full_name: 'Mert Aksoy', phone: '05446205566', age: 28, gender: 'Erkek', complaint: 'Çiftler', total_sessions: 4 },
      { full_name: 'Pelin Uçar', phone: '05357807788', age: 23, gender: 'Kadın', complaint: 'Grup dersi', total_sessions: 8 },
      { full_name: 'Serkan Bulut', phone: '05059102233', age: 46, gender: 'Erkek', complaint: 'Raket kiralama', total_sessions: 1 }
    ]
  },
  genel: {
    clinicName: 'Örnek İşletme',
    ownerName: 'Ayşe Demir',
    staff: [
      { full_name: 'Ayşe Demir', role: 'admin', title: 'İşletme sahibi', color: '#386e5e' },
      { full_name: 'Murat Kaya', role: 'therapist', title: 'Personel', color: '#4b7a9c' },
      { full_name: 'Zeynep Ak', role: 'therapist', title: 'Personel', color: '#b7793f' }
    ],
    clients: [
      { full_name: 'Ahmet Yılmaz', phone: '05324101122', age: 42, gender: 'Erkek', complaint: 'İlk randevu', total_sessions: 1 },
      { full_name: 'Sevgi Karaca', phone: '05335123344', age: 29, gender: 'Kadın', complaint: 'Tekrar eden müşteri', total_sessions: 4 },
      { full_name: 'Onur Özkan', phone: '05446205566', age: 35, gender: 'Erkek', complaint: 'Tekrar eden müşteri', total_sessions: 4 },
      { full_name: 'Filiz Demirci', phone: '05357807788', age: 51, gender: 'Kadın', complaint: 'İlk randevu', total_sessions: 1 },
      { full_name: 'Caner Aydın', phone: '05059102233', age: 38, gender: 'Erkek', complaint: 'Acil', total_sessions: 1 }
    ]
  },
  hali_saha: {
    clinicName: 'Örnek Halı Saha',
    ownerName: 'Tesis Müdürü Kemal Arslan',
    staff: [
      { full_name: 'Saha 1 (Kapalı FIFA Çim)', role: 'admin', title: '7x7 Kapalı Arena', color: '#16a34a' },
      { full_name: 'Saha 2 (Açık Tribünlü)', role: 'therapist', title: '7x7 Açık Saha', color: '#2563eb' },
      { full_name: 'Saha 3 (8x8 Büyük Saha)', role: 'therapist', title: '8x8 Turnuva Sahası', color: '#ea580c' }
    ],
    clients: [
      { full_name: 'Yıldızlar FC (Kpt: Emre)', phone: '05324101122', age: 29, gender: 'Erkek', complaint: 'Çarşamba 21:00 Sabit Abone Takım (Kapora Alındı)', total_sessions: 4 },
      { full_name: 'Kuzey Gücü (Kpt: Hakan)', phone: '05335123344', age: 32, gender: 'Erkek', complaint: 'Haftalık 4 Maç Abonelik + Kaleci Eldiveni', total_sessions: 4 },
      { full_name: 'Teknopark Yazılım Takımı', phone: '05446205566', age: 27, gender: 'Erkek', complaint: 'Kurumsal Akşam Maçı (20:00 - 21:00)', total_sessions: 8 },
      { full_name: 'Anadolu Gençlik (Kpt: Yusuf)', phone: '05357807788', age: 23, gender: 'Erkek', complaint: 'Tek Maç Rezervasyon + Video Kayıt', total_sessions: 1 },
      { full_name: 'Gebze Masterlar (Kpt: Ali)', phone: '05059102233', age: 41, gender: 'Erkek', complaint: 'Cuma 22:00 Aylık Abone', total_sessions: 4 }
    ]
  }
};

/**
 * Seçilen sektöre göre (Fizyoterapi, Diyetisyen, Pilates, Psikolog, Berber, Halı Saha vb.)
 * içinde bulunduğumuz haftanın gerçek tarihlerine göre DOLU ve CANLI bir demo veri seti üretir.
 */
export function buildSectorDemoDataset(sectorKey = 'fizyoterapi') {
  const key = SECTOR_PRESETS[sectorKey] ? sectorKey : 'fizyoterapi';
  const preset = SECTOR_PRESETS[key];
  const profile = SECTOR_DEMO_PROFILES[key] || {
    clinicName: `Örnek ${preset.shortLabel} Merkezi`,
    ownerName: `${preset.staffTitle} Ayşe Yılmaz`,
    staff: [
      { full_name: `${preset.staffTitle} Ayşe Yılmaz`, role: 'admin', title: `${preset.businessSingular} Sahibi`, color: '#059669' },
      { full_name: `${preset.staffTitle} Murat Kaya`, role: 'therapist', title: preset.staffSingular, color: '#2563eb' },
      { full_name: `${preset.staffTitle} Zeynep Demir`, role: 'therapist', title: preset.staffSingular, color: '#7c3aed' }
    ],
    clients: SECTOR_DEMO_PROFILES.fizyoterapi.clients.map(c => ({
      ...c,
      complaint: preset.quickTags?.[0] || preset.serviceSingular
    }))
  };

  const clinicId = `demo-sandbox-${key}`;
  const isPitch = key === 'hali_saha';

  const clinic = {
    id: clinicId,
    is_demo_sandbox: true,
    name: profile.clinicName,
    slug: 'demo-klinik',
    owner_name: profile.ownerName,
    phone: '05000000000',
    email: `demo@${key}.fizyotim.com`,
    status: 'aktif',
    plan: 'premium',
    city: 'Kocaeli',
    district: 'Gebze',
    theme_color: preset.themeColor || '#059669',
    work_start_time: isPitch ? '14:00' : '09:00',
    work_end_time: isPitch ? '23:59' : '19:00',
    working_days: {
      sector_type: key,
      active_days: isPitch ? ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] : ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
      break_enabled: !isPitch,
      break_start: '12:30',
      break_end: '13:30',
      session_locations: isPitch || key === 'berber' ? ['klinik'] : ['klinik', 'evde', 'online']
    },
    working_schedule: {
      sector_type: key,
      active_days: isPitch ? ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] : ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
      break_enabled: !isPitch,
      break_start: '12:30',
      break_end: '13:30',
      session_locations: isPitch || key === 'berber' ? ['klinik'] : ['klinik', 'evde', 'online']
    }
  };

  const staff = profile.staff.map((st, idx) => ({
    id: `demo-staff-${key}-${idx + 1}`,
    clinic_id: clinicId,
    full_name: st.full_name,
    email: `uzman${idx + 1}@demo.com`,
    phone: `0532000001${idx + 1}`,
    role: st.role,
    title: st.title,
    color: st.color,
    is_active: true,
    created_at: new Date().toISOString()
  }));

  const rawServices = Array.isArray(preset.sampleServices) && preset.sampleServices.length > 0
    ? preset.sampleServices
    : SECTOR_PRESETS.fizyoterapi.sampleServices;

  const treatments = rawServices.map((srv, idx) => ({
    id: `demo-treat-${key}-${idx + 1}`,
    name: srv.name,
    price: srv.price,
    duration_minutes: srv.duration_minutes || 60,
    assigned_staff_ids: staff.map(s => s.id),
    created_at: new Date().toISOString()
  }));

  const patients = profile.clients.map((cl, idx) => {
    const clinicalBlock = cl.clinical ? `\n[CLINICAL_DATA]${JSON.stringify(cl.clinical)}[/CLINICAL_DATA]` : '';
    return {
      id: `demo-pat-${key}-${idx + 1}`,
      full_name: cl.full_name,
      phone: cl.phone,
      email: `musteri${idx + 1}@ornek.com`,
      age: cl.age,
      gender: cl.gender,
      address: 'Merkez Mah. Atatürk Cad. No:12',
      complaint: cl.complaint,
      total_sessions: cl.total_sessions || 8,
      notes: clinicalBlock.trim(),
      created_at: new Date(Date.now() - (idx + 2) * 86400000).toISOString()
    };
  });

  const monday = getCurrentWeekMonday();
  const todayYMD = formatLocalYMD(new Date());

  // Bu haftanın günlerine yayılan 12 zengin randevu / maç / seans
  const scheduleSlots = isPitch
    ? [
        { dayOffset: 0, time: '19:00', patIdx: 0, trIdx: 0, stIdx: 0, loc: 'klinik' },
        { dayOffset: 0, time: '21:00', patIdx: 1, trIdx: 2, stIdx: 1, loc: 'klinik' },
        { dayOffset: 1, time: '20:00', patIdx: 2, trIdx: 0, stIdx: 0, loc: 'klinik' },
        { dayOffset: 1, time: '22:00', patIdx: 3, trIdx: 0, stIdx: 2, loc: 'klinik' },
        { dayOffset: 2, time: '19:00', patIdx: 4, trIdx: 2, stIdx: 0, loc: 'klinik' },
        { dayOffset: 2, time: '21:00', patIdx: 0, trIdx: 2, stIdx: 1, loc: 'klinik' },
        { dayOffset: 3, time: '20:00', patIdx: 1, trIdx: 0, stIdx: 0, loc: 'klinik' },
        { dayOffset: 3, time: '21:00', patIdx: 2, trIdx: 0, stIdx: 2, loc: 'klinik' },
        { dayOffset: 4, time: '20:00', patIdx: 4, trIdx: 2, stIdx: 0, loc: 'klinik' },
        { dayOffset: 4, time: '22:00', patIdx: 3, trIdx: 0, stIdx: 1, loc: 'klinik' },
        { dayOffset: 5, time: '18:00', patIdx: 0, trIdx: 1, stIdx: 0, loc: 'klinik' },
        { dayOffset: 5, time: '21:00', patIdx: 1, trIdx: 0, stIdx: 2, loc: 'klinik' }
      ]
    : [
        { dayOffset: 0, time: '09:00', patIdx: 0, trIdx: 0, stIdx: 0, loc: 'klinik' },
        { dayOffset: 0, time: '11:00', patIdx: 1, trIdx: 1, stIdx: 2, loc: 'klinik' },
        { dayOffset: 0, time: '15:00', patIdx: 2, trIdx: 2 % treatments.length, stIdx: 1, loc: 'klinik' },
        { dayOffset: 1, time: '10:00', patIdx: 3, trIdx: 0, stIdx: 0, loc: 'klinik' },
        { dayOffset: 1, time: '14:00', patIdx: 4 % patients.length, trIdx: 1, stIdx: 1, loc: key === 'berber' ? 'klinik' : 'online' },
        { dayOffset: 2, time: '09:00', patIdx: 0, trIdx: 0, stIdx: 0, loc: 'klinik' },
        { dayOffset: 2, time: '11:00', patIdx: 2, trIdx: 1, stIdx: 2, loc: 'klinik' },
        { dayOffset: 2, time: '16:00', patIdx: 1, trIdx: 0, stIdx: 1, loc: key === 'fizyoterapi' ? 'evde' : 'klinik' },
        { dayOffset: 3, time: '10:00', patIdx: 3, trIdx: 2 % treatments.length, stIdx: 0, loc: 'klinik' },
        { dayOffset: 3, time: '15:00', patIdx: 4 % patients.length, trIdx: 0, stIdx: 2, loc: 'klinik' },
        { dayOffset: 4, time: '09:00', patIdx: 0, trIdx: 0, stIdx: 0, loc: 'klinik' },
        { dayOffset: 4, time: '14:00', patIdx: 1, trIdx: 1, stIdx: 1, loc: 'klinik' },
        { dayOffset: 5, time: '11:00', patIdx: 2, trIdx: 0, stIdx: 2, loc: 'klinik' }
      ];

  // Bugünün takvimde kesinlikle dolu görünmesi için bugüne ekstra 2 seans garantile
  const sessions = scheduleSlots.map((slot, idx) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + slot.dayOffset);
    const dateStr = formatLocalYMD(d);
    const pat = patients[slot.patIdx % patients.length];
    const tr = treatments[slot.trIdx % treatments.length];
    const st = staff[slot.stIdx % staff.length];
    const isPastOrEarlier = dateStr < todayYMD || (dateStr === todayYMD && idx % 2 === 0);

    return {
      id: `demo-sess-${key}-${idx + 1}`,
      patient_id: pat.id,
      treatment_id: tr.id,
      therapist_id: st.id,
      session_date: dateStr,
      session_time: `${slot.time}:00`,
      status: isPastOrEarlier ? 'tamamlandi' : 'bekliyor',
      notes: `[LOC:${slot.loc}]`,
      duration_minutes: tr.duration_minutes,
      patient: { id: pat.id, full_name: pat.full_name, phone: pat.phone, total_sessions: pat.total_sessions },
      treatment: { name: tr.name, price: tr.price },
      therapist: { id: st.id, full_name: st.full_name, role: st.role, title: st.title, color: st.color }
    };
  });

  // Tahsilat & Makbuz Örnekleri (Kısmi ödeme ve tam ödemeler - Borçlular ve Makbuz PDF testi için)
  const completedOrActive = sessions.slice(0, 6);
  const payments = completedOrActive.slice(0, 5).map((s, idx) => ({
    id: `demo-pay-${key}-${idx + 1}`,
    session_id: s.id,
    patient_id: s.patient_id,
    amount: idx === 2 ? Math.round(Number(s.treatment.price) * 0.5) : Number(s.treatment.price),
    payment_method: idx % 2 === 0 ? 'Kredi Kartı' : (idx === 1 ? 'Havale / EFT' : 'Nakit'),
    installments: 1,
    payment_date: `${s.session_date}T12:00:00.000Z`,
    patient: { id: s.patient.id, full_name: s.patient.full_name, phone: s.patient.phone, email: 'ornek@mail.com' },
    session: {
      id: s.id,
      session_date: s.session_date,
      session_time: s.session_time,
      treatment: s.treatment,
      therapist: s.therapist
    }
  }));

  // 2 Adet Onay Bekleyen Online Randevu Talebi
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = formatLocalYMD(tomorrow);

  const requests = [
    {
      id: `demo-req-${key}-1`,
      patient_id: patients[0].id,
      treatment_id: treatments[0].id,
      therapist_id: staff[0].id,
      requested_date: tomorrowStr,
      requested_time: isPitch ? '21:00' : '16:00',
      status: 'bekliyor',
      notes: 'Randevu sayfasından geldi.',
      created_at: new Date().toISOString(),
      patient: { id: patients[0].id, full_name: patients[0].full_name, phone: patients[0].phone },
      treatment: { name: treatments[0].name, price: treatments[0].price },
      therapist: { id: staff[0].id, full_name: staff[0].full_name, role: staff[0].role, title: staff[0].title, color: staff[0].color }
    },
    {
      id: `demo-req-${key}-2`,
      patient_id: patients[1].id,
      treatment_id: treatments[1 % treatments.length].id,
      therapist_id: staff[1 % staff.length].id,
      requested_date: tomorrowStr,
      requested_time: isPitch ? '22:00' : '17:00',
      status: 'bekliyor',
      notes: 'Yarım saat gecikebilirim.',
      created_at: new Date(Date.now() - 1800000).toISOString(),
      patient: { id: patients[1].id, full_name: patients[1].full_name, phone: patients[1].phone },
      treatment: { name: treatments[1 % treatments.length].name, price: treatments[1 % treatments.length].price },
      therapist: { id: staff[1 % staff.length].id, full_name: staff[1 % staff.length].full_name, role: staff[1 % staff.length].role, title: staff[1 % staff.length].title, color: staff[1 % staff.length].color }
    }
  ];

  return {
    clinic,
    patients,
    treatments,
    staff,
    sessions,
    payments,
    requests
  };
}
