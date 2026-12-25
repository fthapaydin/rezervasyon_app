# Rezervasyon Platformu — İnceleme, Rakip Analizi ve Modüler Mimari Yol Haritası

Tarih: 11.12.2026
Kapsam: `rezervasyon_app` (yönetim paneli + backend), `fizyo-booking` (müşteri rezervasyon sitesi), `fizyo-superadmin` (platform yönetimi), `fizyotim-mail-bot` (müşteri bulma / toplu mail).

---

## 0. Özet

Ürün özellik bakımından zengin: takvim, sürükle-bırak, tekrarlayan randevu, paket, borç takibi, makbuz/PDF, raporlar, demo sandbox, 9 sektör şablonu. Ama **satışa çıkmadan önce güvenlik altyapısının baştan yazılması gerekiyor**: bugün veritabanı fiilen herkese açık. İkinci büyük konu, “çok sektörlü” yapının şu an yalnızca **etiket değiştirme** seviyesinde olması. Halı saha, tenis kortu ve padel için gerçek bir **kaynak (resource)** ve **kapasite** modeli yok.

Öncelik sırası:
1. Güvenlik ve tenant izolasyonu (P0, satış öncesi zorunlu)
2. Genel veri modeli: kaynak, hizmet ve rezervasyon (P1)
3. Modül sistemi ve sektör şablonları (P1)
4. Gelir getiren özellikler: kapora/ödeme, otomatik hatırlatma, e-Fatura (P2)
5. Kod yapısı: monorepo, router, testler (P2)
6. Mail-bot uyumu (P0, hukuki risk)

---

## 1. Kritik güvenlik açıkları (P0)

| # | Sorun | Yer | Etkisi |
|---|---|---|---|
| 1 | Tüm tablolarda RLS kapalı + `FOR ALL USING (true)` politikaları | `database.sql:178-209, 238-250` | Anon anahtarla herkes tüm klinikleri, hastaları, ödemeleri, şifreleri okur/siler |
| 2 | Anon key kodda gömülü (fallback) | `frontend/src/lib/supabase.js:4`, `fizyo-booking` ve `fizyo-superadmin` aynı dosya, `scripts/test-runner.js:22` | 1. maddeyi herkes için kullanılabilir kılıyor |
| 3 | Giriş tarayıcıda: `clinics.select('*').eq('password', ...)` | `frontend/src/pages/Login.jsx:139` | Şifre kolonu tarayıcıya iniyor; brute-force serbest |
| 4 | Tüm şifreler düz metin, min. 4 karakter; personel varsayılanı `123456`; `demo` içeren e-postaya `demo123` bypass | `server.js:171,221,250`, `rbacUtils.js:29-38`, `tenantIsolation.js:232` | Hesap ele geçirme |
| 5 | Oturum = localStorage JSON (`fizyo_active_user`) | `App.jsx:57-64` | `clinic_id` / `allowed_tabs` değiştirerek başka tenanta veya üst role geçiş |
| 6 | Tenant API’lerinde kimlik doğrulama yok; tenant `x-clinic-id` başlığından alınıyor, yoksa **tüm veriler** dönüyor | `server.js:91-93, 366, 435, 639, 708, 783` | Tüm kliniklerin verisi API’den çekilebilir |
| 7 | Update/delete yalnızca `:id` ile filtreleniyor | `server.js:335, 401, 465, 517, 587, 667, 811` | Başka kliniğin kaydını değiştirme/silme |
| 8 | `POST /api/whatsapp/send-template` açık röle | `server.js:849` | Herhangi bir kliniğin Meta tokenıyla herkese mesaj |
| 9 | CORS her iki dalda da `true` dönüyor | `server.js:20-26` | Her origin kabul |
| 10 | Süper admin girişi kodda sabit kullanıcı/şifre, hata mesajında gösteriliyor, yetki localStorage’da | `fizyo-superadmin/src/pages/Login.jsx:16-29` | Herkes süper admin olur |
| 11 | Booking sitesi tüm kliniklerin seans/talep/personel verisini indiriyor (30 sn’de bir) | `fizyo-booking/src/pages/Calendar.jsx:32-35, 52` | Veri sızıntısı + gereksiz yük |
| 12 | Telefon yazınca hastanın adı ve seans geçmişi açılıyor, doğrulama yok | `fizyo-booking/src/components/BookingModal.jsx:36-46`, `Calendar.jsx:397-422`, `PatientPortal.jsx:41` | **KVKK özel nitelikli (sağlık) veri ihlali** |
| 13 | Rate limit yok | backend geneli | Şifre deneme saldırısı |
| 14 | `backend/node_modules` (1.762 dosya) ve hasta adlı PDF’ler git’te | repo | Repo şişkinliği, kişisel veri |

### Düzeltme planı
1. **Önce:** Supabase anon/service anahtarlarını ve tüm şifreleri **yenile** (git geçmişinde ve bundle’da duruyorlar).
2. **Supabase Auth**’a geç. Klinik sahibi ve personel `auth.users` olur. `memberships(user_id, tenant_id, role)` tablosu eklenir. JWT’ye `tenant_id` ve `role` claim’i konur.
3. `clinics.password`, `staff_meta` şifreleri ve `superadmins.password` kolonları kaldırılır.
4. Her tabloya **`tenant_id NOT NULL`** konur (bugün `patients` ve `treatments` bunu JSON listelerde tutuyor, `tenantIsolation.js` istemcide filtreliyor). Ardından RLS açılır:
   ```sql
   alter table bookings enable row level security;
   create policy tenant_rw on bookings
     using (tenant_id = (auth.jwt()->>'tenant_id')::uuid)
     with check (tenant_id = (auth.jwt()->>'tenant_id')::uuid);
   ```
5. Herkese açık rezervasyon sitesi tablolara doğrudan yazmaz. `SECURITY DEFINER` RPC’ler kullanılır: `public_get_availability(tenant_slug, date)` (yalnızca dolu/boş bilgisi döner, isim vermez) ve `public_create_booking_request(...)` (captcha + telefon OTP).
6. Backend’de tenant her zaman **token’dan** alınır, başlıktan değil. CORS beyaz listesi, `express-rate-limit`, `helmet` ve `zod` ile girdi doğrulama eklenir.
7. Süper admin: Supabase Auth + `role = 'superadmin'` claim’i. Admin işlemleri service key’li backend üzerinden yapılır.
8. Git temizliği: `node_modules`, PDF’ler, mail-bot `data/` takipten çıkarılır, geçmişten silinir (`git filter-repo`).

---

## 2. Fonksiyonel hatalar

- **İki haftalık tekrar 3 günde bir oluşuyor:** `server.js:750` → `i * 3` yerine `i * 14` olmalı.
- **Saat dilimi kayması:** `toISOString().split('T')[0]` UTC+3’te günü kaydırabiliyor (`server.js:758`).
- **Çakışma kontrolü süreyi dikkate almıyor:** yalnızca aynı başlangıç saatine bakılıyor (`Sessions.jsx:303-330`). 90 dakikalık bir randevu, 30 dakika sonra başlayan randevuyla çakışabiliyor. Veritabanında da kısıt yok. *(25.12.2026'da düzeltildi, bkz. "Arayüz ve modüler yapı — Durum")*
- **Hasta kayıtlarında `clinic_id` yok** (`server.js:499`), rezervasyon talepleri de `clinic_id`’siz yazılıyor (`BookingModal.jsx:170`, `PatientPortal.jsx:85`).
- **supabase-js hataları yutuluyor:** `.catch(() => {})` hatayı yakalamıyor (`server.js:281, 1558, 1569`). `:1567` şemada olmayan `description` kolonuna yazıyor.
- **Klinik oluşturma 3 kez kopyalanmış** (`server.js:156, 1200, 1488`) ve davranışları farklı (demo dönüşümü hizmet seed etmiyor).
- **Hooks kuralı ihlali:** `App.jsx:87-122` erken `return` sonrası `useEffect` çağırıyor. *(25.12.2026'da düzeltildi)*
- **Deneme süresi hiç uygulanmıyor:** bitiş tarihi kaydediliyor ama kontrol edilmiyor. MRR değeri sabit kodlanmış (`server.js:1008`).
- **`npm test` canlı veritabanına bağlanıp gerçek kayıtları değiştiriyor** (`scripts/test-runner.js:189-199`).

---

## 3. Rakip analizi (25.12.2026'da yenilendi)

Fiyat ve özellikler satıcıların kendi sayfalarından okundu. `?` = sayfada yazmıyor, yok demek değildir. Birkaç rakibin fiyatı yıl sonunda değişiyor (SalonAppy, Clineo); satış metninde kullanmadan önce yeniden bakılmalı.

### Türkiye: salon ve klinik
| | Aylık fiyat | Sınır | Ücretsiz / deneme | Oto. WhatsApp | Kapora / online ödeme | Şube | Prim | Stok |
|---|---|---|---|---|---|---|---|---|
| **Biz (bugün)** | ₺250 (yıllık ₺2.000) | yok | 14 gün | ✘ (elle wa.me) | ✘ | ✘ | rapor var, prim yok | ✘ |
| Kuaför Adisyon | ₺900 | yok | 14 gün | ✔ | ✘ | ek ücretli | ✔ | ✔ |
| SalonAppy | ₺1.299 / 1.699 / 2.599 (KDV dahil) | personel 8 / 10 / 20 | deneme var | ek modül ₺999/ay | ek modül ₺5.000/ay | Standart+ | Full | Full |
| Planla | ₺1.190 / 1.690 / 2.690 | 100 / 300 / sınırsız randevu | 14 gün iade | ✔ | ✔ | Plus+ | ? | ✔ |
| Salon Randevu | ₺779 / 1.590 / 2.400 / 3.480 (vergi dahil) | personel 3 / 5 / 7 / 10 | ücretsiz plan | ? (SMS var) | ? | ? | sabit prim | Platinum |
| RandevuNet | ücretsiz; ücretli ₺999 | yok | süresiz ücretsiz | ✔ (ücretsizde kontör) | ? | ✔ | ? | ✔ |
| Randevumcepte | ₺1.250 / 1.800 + KDV; ayrıca ₺19.000–38.000 paketler | ? | ? | ? | ? | ? | ? | ? |
| Clineo (klinik) | ₺1.200 / 1.800 + KDV | ? | 14 gün | ✘ (personel gönderir) | ? | Enterprise | Smart | Smart |
| Klininfo (klinik) | ₺1.499 + KDV | ek kullanıcı ücretli | 14 gün | ✔ | ödeme isteği | ? | hakediş | ? |

e-Fatura: SalonAppy (tüm paketler) ve Clineo'da var. Bekleme listesi: yalnızca SalonAppy'de yazıyor (ek modül ₺999/ay).

### Halı saha ve kort
| | Fiyat | Öne çıkan | Yazmayan |
|---|---|---|---|
| ArenaPro | ₺499,99/ay, ₺4.999,90/yıl, 7 gün ücretsiz | kapora, sabit maç ve aidat, gelmeyen takım kaydı ve uyarısı, kantin/stok, şube, 60 dk'lık saatler | bölüşülmüş ödeme, WhatsApp |
| MISSoft | ₺2.000–12.000/yıl | otomatik SMS, çok salon, online ödeme (Gold+) | sabit maç, kapora |
| Playtomic Manager | fiyat yazmıyor, teklifle | maç, turnuva, üyelik, POS | bölüşülmüş ödeme (okunan sayfalarda) |

### Uluslararası
| | Fiyat | Komisyon | Not |
|---|---|---|---|
| Fresha | tek kişi ₺415/ay, ekip ₺275/kişi/ay, 7 gün deneme; ücretsiz plan yok | yalnızca pazaryerinden gelen yeni müşteride; sayfadaki 16 ülke arasında Türkiye yok | kapora, bekleme listesi, no-show koruması; ayda 20 mesaj ücretsiz, sonrası ₺1,30–2,40 |
| Booksy (ABD) | $34,99/ay + ek kişi $20 | isteğe bağlı Boost'ta ilk ziyarette %30 | bekleme listesi, no-show koruması |
| SimplyBook.me | ücretsiz (10 randevu/ay), €13,9 / 29,9 / 59,9 | yok | kapora Basic+; SMS/WhatsApp kontörle |
| Setmore | 4 kişiye kadar ücretsiz, Pro $5/kişi/ay (yıllık) | yazmıyor | kapora ve tekrar yalnız Pro |

### Saat aralığını nasıl çözüyorlar
- SimplyBook.me: tek genel "Timeframe" ayarı (5–60 dk). Tüm hizmet süreleri bunun katı olmak zorunda.
- ArenaPro: halı sahada 60 dk'lık sabit saatler.
- Diğerlerinin okunan sayfalarında bilgi yok.
- Bizde: işletme ayarı, ama seçenekler iş türüne göre sınırlı. Hizmet süresi aralığın katı olmak zorunda değil.

### Bundan çıkanlar
**Eski varsayımlardan değişenler**
- "Halı saha pazarı boş" doğru değil. ArenaPro kapora, sabit maç ve kantini aylık ₺500'e veriyor. Fark, bölüşülmüş ödeme ve herkese açık web rezervasyonunda aranmalı.
- "Türk yazılımları hâlâ SMS kullanıyor" doğru değil. Kuaför Adisyon, Planla, RandevuNet ve Klininfo otomatik WhatsApp sunuyor; bu artık fark değil, giriş koşulu.
- "Komisyonsuz" sözü Fresha'ya karşı Türkiye'de zayıf. Asıl fark: randevu ve personel sınırı olmaması, modüllerin ek ücretli olmaması.

**Gerçek farklarımız**
- Tek üründe 11 iş türü; terimler, modüller ve saat aralığı iş türüne göre değişiyor. İncelenen ürünler tek alana (salon, klinik, saha) odaklı.
- Randevu ve personel sınırı yok.

**Eksikler, önem sırasıyla**
1. [ ] Otomatik hatırlatma (WhatsApp Cloud API, yedek SMS). Satışı en çok engelleyen eksik; mesaj maliyeti kontörle yansıtılabilir.
2. [ ] Kapora / online ödeme (iyzico veya PayTR). Kuaför Adisyon'da yok, SalonAppy'de aylık ₺5.000 ek ücret; en net fırsat burada.
3. [ ] Halı saha için abone saat: tekrarlayan kayıt var, aidat takibi ve gelmeyen takım uyarısı yok.
4. [ ] Bekleme listesi. Rakiplerde az ve ücretli, bizim yapımızda görece küçük iş.
5. [ ] Personel primi, stok, şube. Büyük salonlar için gerekli; ilk üçünden sonra.
6. [ ] e-Fatura / e-Arşiv. Klinik satışında gerekecek.

---

## 4. Hedef modüler mimari

### 4.1 Temel fikir
“Sektör” = **şablon (preset)**, “modül” = **açılıp kapanabilen özellik**. Her işletme (tenant) bir sektör şablonu seçer. Şablon varsayılan modülleri, terimleri, örnek hizmetleri ve özel alanları kurar. İşletme sonradan modül ekleyip çıkarabilir; modüller pakete göre de satılabilir.

```
Tenant ── sector_preset ──► (terimler, varsayılan modüller, örnek hizmetler, özel alan şeması)
   │
   ├── locations (şubeler)
   ├── resources (personel | saha | kort | oda | koltuk | ekipman) + capacity
   ├── services  (süre, tampon, fiyat, gerekli kaynak türleri, kapasite/grup)
   ├── customers (+ custom_fields JSONB, rıza kayıtları)
   ├── bookings  (tstzrange, kaynak, durum, kapora, tekrar kuralı)
   └── tenant_modules (hangi modüller açık + ayarları)
```

### 4.2 Veri modeli (önerilen çekirdek tablolar)
```sql
create extension if not exists btree_gist;

tenants(id uuid pk, slug text unique, name, sector text, timezone text default 'Europe/Istanbul',
        plan text, trial_ends_at timestamptz, status, settings jsonb)
memberships(user_id uuid -> auth.users, tenant_id, role text check (role in ('owner','admin','staff','reception')))
locations(id, tenant_id, name, address, city, district, phone, opening_hours jsonb)
resources(id, tenant_id, location_id, type text,        -- 'staff' | 'court' | 'pitch' | 'room' | 'chair' | 'equipment'
          name, capacity int default 1, user_id uuid null, working_hours jsonb, color, is_active)
services(id, tenant_id, name, duration_min int, buffer_before_min int default 0, buffer_after_min int default 0,
         price numeric, deposit_type text, deposit_value numeric,
         resource_types text[],                          -- örn. {'staff'} veya {'pitch'}
         max_participants int default 1, custom_fields jsonb)
pricing_rules(id, tenant_id, resource_id null, service_id null, weekday int[], time_from time, time_to time, price numeric)  -- halı saha akşam fiyatı vb.
customers(id, tenant_id, full_name, phone, email, birth_date, notes, custom_fields jsonb,
          kvkk_consent_at timestamptz, iys_sms bool, iys_email bool)
bookings(id, tenant_id, location_id, resource_id, service_id, customer_id,
         period tstzrange not null, status text, source text,  -- 'panel' | 'online' | 'whatsapp' | 'recurring'
         participants int default 1, price numeric, deposit_amount numeric, deposit_status text,
         recurrence_id uuid null, cancel_reason text, created_by uuid,
         exclude using gist (resource_id with =, period with &&) where (status in ('confirmed','pending'))  -- ÇİFT REZERVASYONU DB ENGELLER
)
recurrences(id, tenant_id, rule text /* RRULE */, until date)          -- haftalık abone saat, haftalık seans
packages(id, tenant_id, name, service_id, session_count, price, valid_days)
customer_packages(id, tenant_id, customer_id, package_id, remaining, expires_at)
payments(id, tenant_id, booking_id null, customer_id, amount, method, provider, provider_ref, status, paid_at)
records(id, tenant_id, customer_id, booking_id, type, data jsonb, created_by)   -- klinik notu, ölçüm, foto (EHR modülü)
notifications(id, tenant_id, booking_id, channel, template, scheduled_at, sent_at, status)  -- hatırlatma kuyruğu
audit_log(id, tenant_id, user_id, action, entity, entity_id, diff jsonb, at)
tenant_modules(tenant_id, module_key, enabled bool, config jsonb)
```
Not: grup dersleri (pilates, tenis kursu) için bir kaynağın kapasitesi > 1 olduğunda exclusion constraint yerine kapasite kontrolü yapan bir RPC kullanılır (`sum(participants) <= capacity`).

### 4.3 Modül kataloğu
| Modül anahtarı | İçerik | Hangi sektörler |
|---|---|---|
| `core.calendar` | Takvim (gün/hafta/ay/**kaynak bazlı** görünüm), randevu CRUD, çakışma kontrolü | hepsi |
| `core.customers` | Müşteri kartı, özel alanlar, KVKK rızası | hepsi |
| `online_booking` | Herkese açık rezervasyon sayfası, widget, QR, OTP doğrulama | hepsi |
| `reminders` | Otomatik WhatsApp/SMS/e-posta hatırlatma, onay/iptal linki | hepsi |
| `payments` | Kasa, borç, makbuz | hepsi |
| `online_payment` | iyzico/PayTR kapora, kart saklama, no-show ücreti | kuaför, saha, kort, güzellik |
| `packages` | Seans paketi, üyelik, kontör | fizyo, pilates, güzellik, kort |
| `recurring` | Tekrarlayan randevu, **abone saat** | fizyo, saha, kort |
| `clinical_records` | Anamnez, SOAP notu, ölçüm, foto, onam formu | fizyo, diyet, psikoloji, diş |
| `sports` | Saha/kort, maç ilanı, takım/kaptan, bölüşülmüş ödeme, ekipman kiralama | halı saha, tenis, padel |
| `pos_inventory` | Ürün satışı, stok | kuaför, güzellik, saha (büfe) |
| `staff_commission` | Prim, performans | kuaför, güzellik, klinik |
| `waitlist` | Bekleme listesi, boşalan slotu otomatik teklif | hepsi |
| `marketing` | İYS’li SMS kampanyası, doğum günü, kupon, yorum isteme | hepsi |
| `multi_location` | Şube yönetimi | hepsi (üst paket) |
| `einvoice` | e-Arşiv/e-Fatura | hepsi (eklenti) |
| `integrations` | Google Takvim/iCal, webhook | hepsi |
| `ai_assistant` | WhatsApp rezervasyon botu | hepsi (eklenti) |

### 4.4 Sektör şablonu formatı
Mevcut `sectorUtils.js` 717 satırlık bir koddan, **veri** olarak tutulan bir yapıya çevrilir (paylaşılan pakette JSON veya DB’de `sector_presets` tablosu):
```js
export const presets = {
  hali_saha: {
    label: 'Halı Saha',
    terms: { resource: 'Saha', resources: 'Sahalar', customer: 'Müşteri', booking: 'Maç', service: 'Saha Kiralama' },
    defaultResourceType: 'pitch',
    modules: ['core.calendar','core.customers','online_booking','reminders','payments',
              'online_payment','recurring','sports','pos_inventory'],
    slot: { step: 60, defaultDuration: 60 },
    services: [{ name: '1 Saat Kiralama', duration: 60, price: 2500, deposit: { type: 'fixed', value: 500 } }],
    pricingRules: [{ weekday: [1,2,3,4,5], from: '18:00', to: '24:00', priceMultiplier: 1.4 }],
    customerFields: [{ key: 'team_name', label: 'Takım adı', type: 'text' }],
  },
  berber: { terms: { resource: 'Usta', booking: 'Randevu' }, defaultResourceType: 'staff',
            modules: [..., 'staff_commission','pos_inventory','marketing'], slot: { step: 15 } },
  fizyoterapi: { terms: { customer: 'Danışan', booking: 'Seans' },
                 modules: [..., 'packages','recurring','clinical_records'], recordTemplates: ['anamnez','soap','rom'] },
  tenis: { defaultResourceType: 'court', modules: [..., 'sports','packages'], slot: { step: 30 } },
  // pilates, psikoloji, diyetisyen, dis, guzellik, dil_konusma ...
};
```
UI kuralı: Hiçbir sayfada “hasta”, “seans” ya da “fizyoterapist” sabit yazılmaz; hepsi `t('booking')` / `terms.customer` üzerinden gelir. Menü öğeleri `enabledModules`’e göre görünür. Backend de modül kapalıysa ilgili endpoint’i 403 ile reddeder.

### 4.5 Kod organizasyonu (monorepo)
Bugün 4 ayrı repo ve aynı dosyaların kopyaları var: `supabase.js`, `turkeyCities.js`, `sectorUtils.js`, `sessionLocationUtils.js`, `OfflineBanner.jsx` birebir aynı; `scheduleUtils.js` ve `rbacUtils.js` ise kopyalandıktan sonra birbirinden ayrışmış.
```
randevu-platform/            (pnpm workspaces)
  apps/
    panel/        ← rezervasyon_app/frontend   (işletme paneli)
    booking/      ← fizyo-booking               (herkese açık rezervasyon + işletme sayfaları)
    admin/        ← fizyo-superadmin            (platform yönetimi)
    api/          ← rezervasyon_app/backend     (routes/, services/, middleware/, jobs/)
    outreach/     ← fizyotim-mail-bot           (iç araç, internete açılmaz)
  packages/
    shared/       sektör presetleri, şehirler, slot/takvim hesapları, para/tarih yardımcıları
    db/           SQL migration’ları (supabase/migrations), RLS, üretilmiş TS tipleri
    ui/           ortak bileşenler (Toast, Modal, EmptyState, OfflineBanner)
```
Panel tarafında yapılacaklar:
- `react-router` ve sayfa bazlı `lazy()` (şu an 1,9 MB tek JS dosyası)
- Veri çekmek için TanStack Query (şu an tüm veri App’te çekilip prop olarak dağıtılıyor)
- 1.500+ satırlık sayfaları bölmek (Sessions, Login, Patients, SuperAdmin, Settings)
- localStorage’ı doğruluk kaynağı olarak kullanmayı bırakmak (86 kullanım)

Backend: `server.js` (1.652 satır) → `routes/*`, `services/*` ve `middleware/auth.js` (token → `req.tenantId`). Hatırlatmalar için `jobs/` klasörü (Supabase cron veya node-cron + kuyruk).

Test: Vitest (slot hesabı, fiyat kuralları, preset’ler) + RLS testleri (Supabase local) + Playwright ile temel akış. Testler canlı veritabanına **asla** bağlanmamalı.

---

## 5. Mail-bot: hukuki riskler (P0)

- **6563 sayılı Kanun + İYS:** Ticari elektronik ileti için **önceden onay** gerekir. Esnaf/tacir istisnası, şahıs olarak çalışan fizyoterapist, psikolog veya diyetisyen için büyük olasılıkla geçerli değil. “Kamuya açık adres” bir onay dayanağı değildir. Ceza ileti başına kesilir. Son eklenen WhatsApp ve Instagram yöntemleri de aynı kapsamda.
- **KVKK:** `ad.soyad@gmail.com` biçimindeki adresler kişisel veridir. Aydınlatma metni yok; toplanan 290 adres git’e eklenmiş (`data/*.csv/json/txt`).
- **Ret linki:** “İPTAL” yanıtları otomatik işlenmiyor. Gmail/Yahoo toplu gönderici kuralları gereği tek tıkla çalışan HTTPS `List-Unsubscribe-Post` gerekli.
- **Teslim edilebilirlik:** Kişisel Gmail/Outlook SMTP’den soğuk mail göndermek hesabın kapatılmasına yol açar. Ayrı alt alan adı + SPF/DKIM/DMARC + bir e-posta hizmet sağlayıcı (ESP) kullanılmalı.
- **Arama motoru tarama:** Yahoo/DuckDuckGo’yu otomatik taramak kullanım şartlarına aykırı.
- **Güvenlik:** Panel tüm ağ arayüzlerini dinliyor ve yetkisiz. Yerel ağdaki herkes gönderim başlatabilir veya SMTP bilgilerini değiştirebilir (`server.js:47, 205, 368`).

**Öneri:** Soğuk e-postayı durdur. Bunun yerine Google Haritalar’dan işletmeleri listeleyip **telefonla veya yüz yüze** satış yap. Ücretsiz deneme ve davet linki, ortaklık programları (fizyoterapist dernekleri, halı saha federasyonları, berber malzemecileri) ve SEO’ya yönelik sektör sayfaları kullan. Mail-bot kalacaksa yalnızca `localhost`’ta dinlesin, şifre korumalı olsun ve `data/` geçmişten silinsin.

---

## 6. Marka

Ürün “fizyotim”den “RandevuTim”e geçiş aşamasında. Kalan izler: repo ve paket adları, `index.html` meta/OG etiketleri, `sitemap.xml`, `robots.txt`, `.htaccess`, `404.html`, `localStorage` anahtarları (`fizyo_*`), varsayılan sektör `fizyoterapi`, `reminder.js` (“Fizyotim Kliniği”), `ReceiptModal`, `pdfGenerator`, `Reports.jsx` (~46 yer), mail-bot (~138 yer, her sektöre `fizyotim.com` linki gönderiyor).

**Öneri:** Tek bir marka ve alan adı seç (örn. `randevutim.com`, sektör sayfaları `randevutim.com/halisaha`, işletme sayfası `randevutim.com/i/<slug>`). Domain ve marka adını `.env` veya config’e taşı. “Fizyotim” adı istenirse fizyoterapi dikeyinin alt markası olarak kalabilir.

---

## 7. Yol haritası

| Faz | Süre (tahmini) | İçerik | Çıktı |
|---|---|---|---|
| **0 — Acil** | 1–2 gün | Anahtar ve şifre rotasyonu; git temizliği; mail-bot gönderimini durdurma; booking’de tüm tabloyu indiren sorguları kapatma; iki haftalık tekrar hatası | Açık kapı kapanır |
| **1 — Güvenlik temeli** | 1–2 hafta | Supabase Auth, memberships, `tenant_id` backfill, RLS, public RPC’ler, süper admin rolü, CORS/rate limit/helmet | Satılabilir güvenlik seviyesi |
| **2 — Genel model** | 2–3 hafta | resources/services/bookings + exclusion constraint, `tstzrange` + timezone, veri göçü (patients→customers, sessions→bookings), kaynak bazlı takvim görünümü | Halı saha ve kort gerçekten çalışır |
| **3 — Modül sistemi** | 1–2 hafta | `tenant_modules`, preset’leri veriye çevirme, terim sözlüğü, menü/endpoint koruması, monorepo | Tek kod tabanı, N sektör |
| **4 — Gelir özellikleri** | 2–4 hafta | Otomatik WhatsApp/SMS hatırlatma (Netgsm + WA Cloud API), iyzico/PayTR kapora, müşterinin kendi iptal/erteleme işlemi, bekleme listesi, abonelik faturalandırması (deneme bitince kilit) | Satış argümanları |
| **5 — Farklılaştırıcılar** | sürekli | Sports modülü (bölüşülmüş ödeme, abone saat, takım), e-Arşiv, Google Takvim, PWA, çoklu şube, İYS’li kampanya, WhatsApp AI botu | Rakiplerden ayrışma |

### Faz 0 — Durum (11.12.2026)

**Kodda yapılanlar**
- [x] Supabase URL/anon key koddan çıkarıldı (3 frontend + `scripts/`); değerler git’e girmeyen `.env.local` dosyalarında, örnekler `.env.example`’da
- [x] `backend/node_modules`, müşteri adlı PDF’ler ve mail-bot `data/` git takibinden çıkarıldı, `.gitignore`’a eklendi
- [x] Booking: takvim, hizmet, personel ve “randevu durumu sorgula” yalnızca seçili kliniğe sınırlandı; `password`, `whatsapp_api_key` ve personel `email/password` herkese açık sorgulardan çıkarıldı; telefonla isim otomatik doldurma kaldırıldı (maskeli gösterim)
- [x] Booking: yeni müşteri kaydı canlı şemada olmayan `patients.clinic_id` yerine `[CID:…]` etiketiyle yapılıyor
- [x] Backend: iki haftalık tekrar 14 gün, tekrar sayısı/tarih doğrulaması, UTC tarih hesabı
- [x] Backend: CORS yalnızca izinli alan adları (+ `CORS_ORIGINS` env)
- [x] Mail-bot: yalnızca `127.0.0.1`’de dinliyor, açık CORS kaldırıldı, başka origin’den gelen POST’lar reddediliyor

**Elle yapılması gerekenler (kod dışı)**
- [ ] **Supabase anahtar rotasyonu:** Supabase → Project Settings → API → JWT secret’ı yenile. Yeni anon key’i üç `.env.local` dosyasına (`rezervasyon_app/frontend`, `fizyo-booking`, `fizyo-superadmin`) ve hosting ayarlarına yaz. Backend `.env`’deki anahtarı da güncelle.
- [ ] **Şifre değişimi:** Tüm klinik ve personel şifreleri ile süper admin şifresi değiştirilmeli (düz metin olarak saklandılar ve anon key ile okunabiliyorlardı).
- [ ] **Canlı backend `.env`:** `CORS_ORIGINS=https://randevu.fizyotim.com,...` satırını ekle (booking ve superadmin alan adları). Eklenmezse bu alan adlarından backend’e gelen istekler tarayıcıda engellenir.
- [ ] **Git geçmişi temizliği:** Silinen dosyalar (node_modules, müşteri PDF’leri, mail listeleri) ve eski anahtarlar commit geçmişinde duruyor. `git filter-repo` ile geçmiş yeniden yazılıp **force push** yapılmalı. Geri alınamaz bir işlem olduğu için ayrıca onay verilerek yapılacak; öncesinde rotasyon tamamlanmış olmalı (eski anahtar geçmişten silinse de bir kez sızdı sayılır).

**Faz 1’e kalanlar:** RLS hâlâ kapalı; personel şifreleri `working_days.staff_meta` JSON’unda; süper admin girişi koda yazılı; yönetim panelindeki `PatientPortal.jsx` tüm kliniklerde arıyor; backend’deki `clinic_id` yazan insert’ler canlı şemayla uyumsuz (`sessions`, `patients`, `payments`, `session_requests` tablolarında kolon yok).

### Faz 1 — Durum (11.12.2026): kod tamam, yayına alınmadı

**Yaklaşım:** Supabase Auth'a tam geçiş yerine giriş backend'de yapılır.
- Şifreler bcrypt ile `app_credentials` tablosunda tutulur.
- Backend, Supabase JWT secret'ı ile imzalı bir token verir. Token'da `role: authenticated`, `clinic_id` ve `app_role` (`owner` / `admin` / `therapist` / `secretary` / `superadmin`) bulunur.
- Frontend'ler bu token'ı supabase-js'in `accessToken` seçeneğiyle gönderir; veritabanı her isteği RLS ile bu claim'lere göre sınırlar.
- Backend'in kiracı route'ları da kullanıcının token'ıyla açılmış istemciyi kullanır, böylece backend'de de RLS geçerlidir.
- Service role anahtarı yalnızca giriş, kayıt ve süper admin işlemlerinde kullanılır.

Tüm Faz 1 değişiklikleri üç depoda da `faz1-guvenlik` dalında; main'e birleştirilmedi.

**Yapılanlar**
- [x] **Migration 01** (`supabase/migrations/20261211_01_faz1_guvenlik.sql`):
  - 5 tabloya `clinic_id` eklenir ve geri doldurulur; varsayılan değer token'dan gelir.
  - Şifreler bcrypt ile `app_credentials` tablosuna taşınır.
  - Personel e-postası değişince giriş e-postası da değişir (trigger).
  - `clinics_guard`: işletme kendi paketini, durumunu veya deneme süresini değiştiremez.
  - Tüm tablolarda RLS açılır.
  - Herkese açık RPC'ler: `public_list_clinics`, `public_get_clinic`, `public_clinic_catalog`, `public_busy_slots`, `public_lookup_by_phone`, `public_create_booking_request`.
- [x] **Migration 02:** düz metin şifreleri siler.
- [x] **Migration testleri** (`supabase/tests`, `npm test`): bellekte çalışan Postgres (PGlite) üzerinde 54 kontrol; hepsi geçiyor. Kapsam:
  - backfill ve bcrypt doğrulaması;
  - anonim kullanıcının hiçbir tabloyu okuyamaması;
  - iki işletme arasında okuma/yazma sızıntısı olmaması;
  - terapistin kendini yönetici yapamaması;
  - deneme süresi koruması;
  - RPC kuralları;
  - 01'in iki kez çalıştırılabilmesi;
  - 02 temizliği.
- [x] **Backend:**
  - Giriş noktaları: `/api/auth/login`, `/api/auth/me`, `/api/auth/password`, `/api/staff/:id/password`.
  - Kiracı route'larında `requireAuth`; klinik token'dan alınır, `x-clinic-id` ve gövdedeki `clinic_id` dikkate alınmaz.
  - `/whatsapp/send-template` kimlik doğrulaması istiyor.
  - Sahip/yönetici kontrolü (personel ve klinik ayarları).
  - `helmet`; rate limit (girişte 20/15 dk, kayıtta 10/saat, genel 300/dk).
  - Hesap kilidi: 5 hatalı denemede 15 dakika.
  - En az 8 karakterlik şifre zorunluluğu.
  - Süper admin girişi yalnızca `.env` ile (veritabanı yedeği ve eski `sa1.` token'ı kaldırıldı); dönen token Supabase JWT'si.
  - Kayıt, süper admin klinik açma, şifre sıfırlama ve demo dönüştürme bcrypt kullanıyor. Demo dönüşümünde geçici şifre artık rastgele 12 karakter ve notlara yazılmıyor.
  - Duman testi: `cd backend && npm run test:auth` (sahte Supabase'e karşı 21 kontrol).
- [x] **Yönetim paneli:**
  - Giriş backend'de; istemci tarafı şifre kontrolü ve `demo123` arka kapısı kaldırıldı.
  - Token `supabase.js` + `session.js` içinde. Açılışta token yoksa çıkış yapılır, varsa yetkiler `/auth/me` ile sunucudan tazelenir. 401 gelince otomatik çıkış.
  - Personel şifresi bcrypt ile kaydediliyor; karttaki "şifreyi göster / kopyala" kaldırıldı.
  - Ayarlardaki şifre değişikliği mevcut şifreyi doğruluyor.
  - Kayıt yalnızca backend üzerinden; doğrudan Supabase'e yazan yedek yol kaldırıldı.
  - `PatientPortal` yalnızca `?clinic=slug` bağlantısıyla ve RPC'lerle çalışıyor.
- [x] **fizyo-booking:**
  - Tüm veri erişimi RPC'lerde; tablolara doğrudan sorgu kalmadı.
  - Sorgulamada isim maskeli, notlar yok, yalnızca son 90 gün.
  - Talep kuralları sunucuda.
- [x] **fizyo-superadmin:**
  - Koddaki `admin@fizyotim.com / admin123` girişi kaldırıldı; giriş backend'de ve token'la.
  - Klinik açma ve şifre sıfırlama backend üzerinden; listede şifre gösterimi kaldırıldı.
  - Yeni `.env` değişkeni: `VITE_API_URL`.
- [x] Faz 1 sırasında bulunan mevcut hatalar: Supabase sorgularına eklenen `.catch()` hata veriyordu. Bu yüzden:
  - self-serve kayıt işletmeyi oluşturduktan sonra 500 hatası dönüyordu;
  - booking sitesindeki demo başvuruları hiç kaydedilmiyordu;
  - backend'in eklediği hizmetler `clinic_id` olmadan oluşuyordu.

**Doğrulanamayanlar:** Gerçek Supabase'e karşı uçtan uca test yapılmadı. Migration canlıya uygulanmadığı için yeni RPC'ler ve RLS canlıda yok. Tarayıcıda giriş, randevu alma ve realtime bildirimleri migration uygulandıktan sonra denenmeli.

**Yayına alma sırası (elle)**
1. [ ] Mümkünse önce **ayrı bir test Supabase projesi** aç (ücretsiz). Canlı veritabanının şemasını oraya kur, 01'i çalıştır, uygulamaları oraya bağlayıp dene.
2. [ ] Supabase → Project Settings → API ekranından **JWT Secret** (legacy HS256) ve **service_role** anahtarını al. Proje yeni asimetrik JWT anahtarlarına geçtiyse legacy secret'ın hâlâ geçerli olduğunu kontrol et; yoksa token doğrulanmaz.
3. [ ] Backend `.env`: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` ve en az 12 karakterlik `SUPERADMIN_PASSWORD` ekle.
4. [ ] fizyo-superadmin hosting ayarlarına `VITE_API_URL` ekle.
5. [ ] SQL Editor'de **01**'i çalıştır. `NOTICE` satırlarında işletmeye bağlanamayan kayıt sayısını not et.
6. [ ] **Hemen ardından** backend'i ve 3 frontend'i `faz1-guvenlik` dalından yayına al. Eski frontend'ler RLS açıldıktan sonra veri göremez.
7. [ ] İşletme sahibi, personel ve süper admin girişini dene. Booking sitesinden bir randevu talebi gönder; panelde göründüğünü kontrol et.
8. [ ] Sorun yoksa **02**'yi çalıştır (düz metin şifreler silinir, geri alınamaz).
9. [ ] Şifresi varsayılan `123456` olan personele işletme sahibi Personel ekranından yeni şifre verir; bu personel o zamana kadar giriş yapamaz. 8 karakterden kısa şifreler de girişte çalışmaya devam eder, yalnızca yeni şifreler 8+ karakter olmalı.

**Faz 1 sonrası açık kalanlar**
- `clinic_id NOT NULL` (bağlanamayan kayıtlar temizlendikten sonra).
- Tablo bazında rol kısıtları (ör. terapist ödemeleri görmesin); şu an kısıt işletme bazında.
- Telefon OTP doğrulaması (Faz 4): telefonu bilen kişi, maskeli isimle son 90 günün randevularını görebiliyor.
- Token 12 saat geçerli ve localStorage'da tutuluyor; ileride httpOnly cookie ve yenileme token'ı düşünülebilir.
- Paneldeki eski `[CID:...]` / `tenant_patient_ids` / `tenant_treatment_ids` mantığı ve `filterTenantData` artık gereksiz; Faz 2'de kaldırılabilir.

### Arayüz ve modüler yapı — Durum (25.12.2026): kod tamam, yayına alınmadı
Dal: üç uygulamada da `arayuz-moduler`.

**Nasıl çalışıyor**
- İş türü ve açık modüller işletme kaydında durur. Süper admin hesabı açarken ya da sonradan seçer; işletme kendi Ayarlar ekranından da değiştirebilir. Menü, personel yetki listesi ve randevu sitesi buna göre şekillenir.
- Ayarlar yalnızca `getClinicSettings(clinic)` ile okunur (`working_schedule` + `working_days`, ikincisi üstün). Kolonlar doğrudan okunmaz.
- Ortak kurallar `shared/` klasöründedir ve `node scripts/sync-shared.mjs` ile kopyalanır. Uygulamalardaki kopyalar elle düzenlenmez. Kontrol: `--check`.
- Randevu bağlantısı panelde `lib/bookingUrl.js`, süper adminde `lib/api.js` üzerinden üretilir.

**Düzelen hatalar**
- Ayarlar'da değiştirilen iş türü, modül ve saatler gerçek hesaplarda etkisiz kalıyordu.
- Özet sayfasından kopyalanan bağlantı `?klinik=` yazıyordu, randevu sitesi `?clinic=` okuyordu; müşteri ilk sıradaki başka bir işletmeye düşüyordu. Bulunamayan bağlantı artık başka işletmeye yönlenmez, eski biçim de çalışır.
- Tanıtım sayfasındaki form, kayıt başarısız olsa da "alındı" diyordu.
- Süper admin yeni işletmede iş türü seçemiyordu, hepsi fizyoterapi açılıyordu; deneme hesapları "Pasif" görünüyordu.
- Berber, saha gibi işletmelerde ayar yapılmadan "Evde / Uzaktan" seçeneği çıkıyordu.
- Müşteriye giden mesajlar her işletmede "Fizyotim Kliniği" adıyla ve klinik diliyle gidiyordu, Ayarlar'daki şablonlar kullanılmıyordu. Artık tek kaynak `shared/messageUtils.js` (panel + backend); işletmenin adı ve kendi metni kullanılır.
- Makbuz ve rapor PDF'leri sektörün terimlerini kullanır. "Resmi kayıt geçerliliği taşır" ibaresi kaldırıldı, "Mali belge yerine geçmez" yazıldı.
- Çakışma kontrolü hizmet süresine bakıyor; bitişik randevular serbest, iptaller sayılmıyor. Kural `shared/conflictUtils.js` ve `20261225_01_cakisma.sql` içinde; biri değişirse diğeri de değişmeli. Veritabanı aynı anda gelen iki kaydı da ayırır.
- Panelden eklenen tek ve tekrarlayan randevular hem doğrudan hem backend üzerinden, yani iki kez yazılıyordu. Artık bir kez yazılıyor.
- Dolu saatteki talep onaylanınca talep kapanıyor ama takvime yazılamayabiliyordu. Artık önce randevu yazılıyor; saat doluysa talep beklemede kalıyor.
- Randevu sitesi iptal edilen randevuları dolu, "Fark etmez" seçiliyken tek kişinin doluluğunu herkes için dolu gösteriyordu.
- Yer seçilmeden kaydedilen randevunun notuna `[Yer: undefined]` yazılıyordu.
- Panelden gönderilen abonelik talebi hiç kaydedilmiyordu, kullanıcı yine de "alındı" görüyordu.
- İptal edilen randevular borca yazılıyor, bir müşterinin fazla ödemesi başkasının borcunu Özet'te kapatıyordu. Tek kaynak artık `frontend/src/lib/balance.js`.
- Raporlarda "son 7/30 gün" gelecekteki randevuları da sayıyordu.
- Not kaydetme, silme ve hizmet atama hataları kullanıcıya gösterilmiyordu.
- Panel her açılışta bekleyen eski talepleri "Yeni talep" diye bildiriyordu.
- Dışa aktarılan tabloda `=` ile başlayan metinler formül olarak çalışabiliyordu.
- Hizmet kapanışı veya molayı aşıyorsa randevu sitesi o saati artık sunmuyor.

**Saat aralığı**
- Varsayılan her iş türünde saat başıdır. Seçenekler `shared/sectorUtils.js` içindeki `SECTOR_SLOT_INTERVALS` ile sınırlanır:
  - Halı saha: yalnızca 60 dk (ayar ekranda görünmez).
  - Kort, pilates, psikoloji, dil-konuşma: 60 veya 30.
  - Fizyoterapi, diyetisyen, diş, güzellik, berber, diğer: 60, 30 veya 15.
- Seçim `working_days.slot_interval` içinde durur, migration gerekmez. İş türü değişince izin verilmeyen değer 60 sayılır.
- Panel takvimi en sık yarım saatlik satır gösterir; çeyrek saatlik randevu kendi satırında görünür.
- Kapanış 24:00'e kadar seçilebilir.

**Yayına alırken (elle)**
1. [ ] Faz 1'deki 01 numaralı migration'dan sonra `20261212_01_moduller.sql` çalıştırılacak.
2. [ ] Ardından `20261225_01_cakisma.sql` çalıştırılacak. Eski kayıtları değiştirmez; önce mükerrer randevu olup olmadığına bakmak iyi olur (iki kez yazma hatasından kalmış olabilir).
3. [ ] Panel ve süper admin hosting ayarlarına `VITE_BOOKING_URL` eklenecek (yoksa `https://randevu.fizyotim.com` kullanılır).

**Açık kalanlar**
- Bir hizmetin süresi uzatılırsa eski randevular yeniden denetlenmez; süre randevuya değil hizmete yazılı.
- Çalışma saati ve saat aralığı yalnızca randevu sitesinde denetlenir, veritabanı işlevi denetlemez.
- Gece yarısını geçen mesai (örn. 01:00'e kadar) desteklenmiyor; halı saha için gerekebilir.
- Borç, hizmetin bugünkü fiyatından hesaplanır; fiyat değişince eski borçlar da değişir. Randevuya fiyat yazılmalı.
- "Gelmedi" işaretlenen ve henüz gelmemiş randevu borca yazılmaya devam ediyor; işletme kararı gerekiyor.
- Panelde eski bir süper admin (`pages/SuperAdmin.jsx`) ve randevu sayfası (`PatientPortal.jsx`) duruyor; ayrı uygulamalar varken kaldırılmalı veya yönlendirilmeli.
- Randevu sitesinde takvim "Fark etmez" sunuyor, form yine de personel seçtiriyor.
- Backend'de yalnızca geliştirmede kullanılan nodemon için orta seviye iki güvenlik uyarısı var.
- KVKK, gizlilik ve sözleşme sayfaları yok; tanıtım sayfasındaki tıklanmayan metinler kaldırıldı.
- Ürün adı kararı (bkz. 6. Marka): sektör şablonlarında farklı adlar var, genel ad şimdilik "Fizyotim".
- `npm run test:live` bağlı veritabanında kayıt değiştirir; test projesi açılmadan çalıştırılmamalı. Günlük testler `npm test`.
- Karekod görseli dış bir servisten (api.qrserver.com) geliyor.

### Kural incelemesi, güvenlik ve süper admin — Durum (25.12.2026): kod tamam, yayına alınmadı
Kurallar ve her birinin durumu: `dokuman/SPEC.md`. Yeni işte önce kural yazılır.

**Yayına alırken (elle), sırayla**
1. [ ] Önceki migration'lardan sonra `20261225_02_yetki_ve_gizlilik.sql` çalıştırılacak. **Yeni backend ve arayüzlerden önce** çalışmalı. `20261211_01` bir daha çalıştırılırsa bu da ardından yeniden çalıştırılmalı.
   Ardından `20261225_03_deneme_bitisi.sql` çalıştırılacak. **Dikkat:** süresi çoktan bitmiş deneme hesapları o anda salt okunur olur. Kullanmaya devam eden varsa önce süper adminden süresini uzatın ya da hesabı aktif yapın. Liste: `select name, trial_ends_at from clinics where status = 'deneme' and trial_ends_at < now();`
   En son `20261225_04_fiyat_ve_kendi_takvimi.sql` çalıştırılacak. Eski randevulara o günkü fiyat yazılır; yakında zam yapılacaksa önce bu çalışmalı. `20261225_02` bir daha çalıştırılırsa `03` ve `04` de yeniden çalıştırılmalı.
2. [ ] Hemen ardından backend ve üç arayüz birlikte yayına alınacak. Arada kalan sürede eski süper admin müşteri ve randevu sayılarını gösteremez.
3. [ ] `node backend/scripts/totp-secret.js` ile anahtar üretilip sunucuya `SUPERADMIN_TOTP_SECRET` olarak eklenecek, aynı anahtar doğrulama uygulamasına girilecek. Eklenmezse giriş yalnızca şifreyle çalışır.
4. [ ] Backend `.env` dosyasına `BOOKING_URL` eklenecek (yoksa `https://randevu.fizyotim.com`).
5. [ ] Barındırma Apache değilse `.htaccess` içindeki güvenlik başlıkları oranın ayarlarına yazılacak.
6. [ ] Personel yetkileri gözden geçirilecek: ödeme yetkisi olmayan artık tutar görmez, ekip ve ayarları yalnızca yönetici rolü açar.

**Karar bekleyenler**
- "Gelmedi" ve henüz gelmemiş randevular borca yazılsın mı?
- Paneldeki eski `pages/SuperAdmin.jsx`, `DiagnosticsModal` ve süper admin deposundaki tek seferlik betikler (`update*.cjs`, `update1.js`, `update2.js`, `replace.py`, `fix_clinics.cjs`) silinsin mi?

### Fiyatlandırma önerisi
Bugünkü fiyat (₺250/ay) incelenen Türk rakiplerin ücretli paketlerinin çok altında (₺500–3.480). Otomatik hatırlatma gelmeden fiyat artırmak zor; geldiğinde aşağıdaki paketler rakiplerin yine altında kalır. RandevuNet ücretsiz olduğu için yalnızca ucuzlukla satış yapmak da yeterli değil.

| Paket | Fiyat (örnek) | İçerik |
|---|---|---|
| Başlangıç | Ücretsiz / 1 kaynak | Takvim, online rezervasyon, 50 randevu/ay |
| Profesyonel | ₺499–799/ay, 3 kaynağa kadar | + otomatik hatırlatma, paketler, raporlar |
| İşletme | ₺1.299–1.999/ay | + kapora/online ödeme, çoklu şube, prim, stok |
| Eklentiler | kullanım başına | SMS kontörü, WhatsApp mesajı, e-Fatura, AI bot |

Komisyon, randevu sınırı ve modül başına ek ücret olmaması satış metninin ana noktası olabilir (Fresha'nın komisyonu Türkiye'de görünmüyor, bkz. 3).

---

## 8. Halihazırda iyi olanlar (korunmalı)
- Sektör bazlı demo sandbox ve 30 saniyede kayıt akışı: güçlü bir satış aracı.
- Takvimde sürükle-bırak, hafta kopyalama, tekrarlayan randevu.
- Makbuz/PDF, borç takibi, personel performans raporları.
- Sektör başına dinamik metrik formu (EHR modülünün tohumu).
- Bildirim sesi + realtime talepler, karanlık mod, çevrimdışı banner.
