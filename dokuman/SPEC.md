# Randevu platformu: kurallar (spec)

Son inceleme: 25.12.2026. Kapsam: panel (`rezervasyon_app/frontend`), sunucu (`rezervasyon_app/backend`), veritabanı (`rezervasyon_app/supabase`), randevu sitesi (`fizyo-booking`), süper admin (`fizyo-superadmin`).

Bu dosya sistemin **ne yapması gerektiğini** söyler. Yeni iş şu sırayla yapılır: önce buradaki kural yazılır ya da değiştirilir, sonra testi, sonra kodu. Kod ile kural çelişiyorsa biri hatalıdır; hangisi olduğuna karar verilmeden kod değiştirilmez.

Durumlar:
- **Uyuyor**: kod kuralı zaten sağlıyordu.
- **Düzeltildi**: bu incelemede sağlanır hale geldi. Yayına alınana kadar canlıda eski davranış sürer.
- **Eksik**: kural henüz sağlanmıyor.
- **Karar**: kuralın kendisi belli değil, iş kararı gerekiyor.

Testler: `rls` = `node supabase/tests/rls.test.mjs`, `auth` = `cd backend && npm run test:auth`, `ayar` = `npm run test:settings`. "Tarayıcı" = sahte sunucuyla elle denendi.

## 1. İşletme ayrımı ve yetki (YET)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| YET-1 | Bir işletme başka işletmenin hiçbir kaydını okuyamaz, değiştiremez; kendi kaydını başkasının kaydına bağlayamaz. | Düzeltildi (bağlama kısmı) | rls |
| YET-2 | Ekip ve işletme ayarlarını yalnızca sahip ya da yönetici değiştirir. | Düzeltildi | rls, auth |
| YET-3 | Ödemeleri yalnızca Ödemeler veya Raporlar yetkisi olan görür, yalnızca Ödemeler yetkisi olan yazar. | Düzeltildi | rls |
| YET-4 | Tutarları göremeyen personelin ekranında borç, tahsilat ve tutarlı PDF yer almaz. | Düzeltildi | Tarayıcı |
| YET-5 | Yetkisi olmayan işlem başarılıymış gibi görünmez, neden olmadığı Türkçe yazılır. | Düzeltildi | Tarayıcı |
| YET-6 | Personelin yetkisi tek yerde durur: `staff.allowed_tabs`; boşsa rolün varsayılanı geçerlidir. | Düzeltildi | rls |
| YET-7 | Personelin "yalnızca kendi takvimi" sınırı veritabanında da geçerlidir. Kişisi seçilmemiş kayıtları herkes görür; ödeme ya da rapor yetkisi olan hepsini okur ama yalnızca kendininkini değiştirir. | Düzeltildi (`20261225_04`) | rls, settings, tarayıcı |

## 2. Giriş ve oturum (OTR)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| OTR-1 | Şifreler yalnızca özet (bcrypt) olarak saklanır ve hiçbir yanıtta dönmez. | Uyuyor | auth |
| OTR-2 | Şifre değişince, personel kapatılınca, rolü düşünce ya da işletme pasife alınınca eski oturumlar hemen geçersiz olur. | Düzeltildi (önceden 12 saat açık kalıyordu) | rls, auth |
| OTR-3 | Şifresini değiştiren kişinin kendi oturumu sürer. | Düzeltildi | auth |
| OTR-4 | Süresi dolan oturumda ekran boş liste göstermez, giriş ekranı açılır. | Düzeltildi | Tarayıcı |
| OTR-5 | Süper admin girişinde şifreye ek olarak doğrulama kodu istenebilir; oturum en çok 4 saattir. | Düzeltildi. Kod, `SUPERADMIN_TOTP_SECRET` tanımlanınca devreye girer | auth, Tarayıcı |
| OTR-6 | Beş yanlış denemede hesap 15 dakika kilitlenir. | Uyuyor. Yan etkisi: başkası bilerek kilitleyebilir | auth |

## 3. Randevu ve takvim (RAN)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| RAN-1 | Aynı kişi ya da saha aynı anda iki randevuya yazılamaz; hesap hizmetin süresine göre yapılır. | Uyuyor | rls, ayar |
| RAN-2 | Randevu, mesai ve mola saatlerine baştan sona sığmalıdır. | Randevu sitesinde uyuyor. Veritabanı işlevi denetlemiyor; talep yine de onaydan geçiyor | ayar |
| RAN-3 | Gece 24:00'te kapanan işletmede 23:00-24:00 randevusu alınabilir. | Düzeltildi (siteden kayıt olan halı sahalar son saati kaybediyordu) | ayar |
| RAN-4 | Saat aralığı seçenekleri iş türüne göre değişir. | Uyuyor | ayar |
| RAN-5 | Takvim, kayıt sayısı ne olursa olsun bütün randevuları gösterir. | Düzeltildi (1000 kayıttan sonra en yeniler görünmüyordu) | Kod |
| RAN-6 | Gece yarısını geçen mesai girilebilir (en geç 06:00). Taşan saatler ertesi günün başında görünür. | Düzeltildi | settings, tarayıcı |

## 4. Hizmet ve ekip (HIZ)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| HIZ-1 | Hizmete kişi atanmamışsa herkes verebilir. Yeni personel eklemek bu hizmetleri ona bağlamaz. | Düzeltildi (eklenince diğer personel randevu sayfasından düşüyordu) | ayar, Tarayıcı |
| HIZ-2 | Bir hizmetin son kişisi listeden çıkarılamaz, kullanıcı uyarılır. | Düzeltildi | ayar |
| HIZ-3 | Ücretsiz (0 ₺) hizmet tanımlanabilir. | Düzeltildi | Kod |

## 5. Müşteri ve ödeme (ODE)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| ODE-1 | Müşteri silinince geçmişi tek işlemde silinir, yarıda kalmaz. Ödemesi olan müşteriyi yalnızca ödeme yetkilisi siler. | Düzeltildi | rls, Tarayıcı |
| ODE-2 | Randevu silinince ona bağlı tahsilat kaybolmaz. | Düzeltildi | rls |
| ODE-3 | Birden çok seansı kapatan tahsilat ya tümüyle yazılır ya hiç yazılmaz. | Düzeltildi (hata olursa iki kez yazılabiliyordu) | Kod |
| ODE-4 | İptal edilen randevu borç sayılmaz; bir müşterinin fazla ödemesi başkasının borcunu kapatmaz. | Uyuyor | ayar |
| ODE-5 | Borç, randevunun alındığı günkü fiyatla hesaplanır. | Düzeltildi (`20261225_04`). Eski randevulara migration günündeki fiyat yazılır | rls, settings, tarayıcı |
| ODE-6 | "Gelmedi" ve günü gelmemiş randevular da borca yazılır; yalnızca iptal edilen yazılmaz. | Uyuyor (karar: 26.12.2026) | settings |

## 6. Herkese açık randevu sitesi (SIT)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| SIT-1 | Siteye yalnızca randevu için gereken bilgi gider. İşletmenin e-postası, paketi ve iç ayarları gitmez. | Düzeltildi | rls |
| SIT-2 | Telefonla sorgulama, talep ve başvuru gönderme sayısı sınırlıdır; sınır aşılınca Türkçe uyarı çıkar. | Düzeltildi | rls, Tarayıcı |
| SIT-3 | Pasif işletmenin sayfası açılmaz. | Düzeltildi | rls |
| SIT-4 | Telefon numarasını bilmek geçmiş randevuları görmeye yetmez. | Eksik: SMS doğrulaması yok; ad maskeli, süre 90 günle sınırlı | |

## 7. Süper admin (SUP)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| SUP-1 | Süper admin işletmelerin müşteri, randevu ve ödeme kayıtlarını okuyamaz; yalnızca sayıları görür. | Düzeltildi | rls |
| SUP-2 | Süper adminin işletme hakkındaki notunu işletme göremez. | Düzeltildi (not işletmenin oturumuna gidiyordu) | rls, auth |
| SUP-3 | Hesaplarda yapılan her değişiklik kim, ne zaman, neyi bilgisiyle kayda geçer. | Düzeltildi | rls, Tarayıcı |
| SUP-4 | Hesap açma ya tümüyle olur ya hiç olmaz; giriş, personel ve örnek hizmetler birlikte açılır. | Düzeltildi | auth |
| SUP-5 | Silmek için işletmenin adı yazılır; pasife almanın sonucu önceden söylenir. | Düzeltildi | Tarayıcı |
| SUP-6 | Kayıtlı bir işletmenin abonelik isteği ikinci bir hesap açmaz, var olan hesabı aktif eder. | Düzeltildi | Tarayıcı |
| SUP-7 | Deneme bitiş tarihi görünür ve değiştirilebilir; aktif olan hesapta deneme uyarısı çıkmaz. | Düzeltildi | rls, Tarayıcı |
| SUP-8 | Deneme süresi bitince hesap salt okunur olur: kayıtlar görünür, ekleme, değiştirme ve silme kapanır, randevu sayfası yeni talep almaz. Giriş, şifre değiştirme ve abonelik isteği açık kalır. Süre uzatılınca ya da hesap aktif olunca kendiliğinden açılır. | Düzeltildi | rls, auth, ayar, Tarayıcı |

## 8. Gizli bilgi ve altyapı (ALT)

| No | Kural | Durum | Kontrol |
|---|---|---|---|
| ALT-1 | WhatsApp anahtarı tarayıcıya gitmez, yalnızca son dört hanesi görünür. | Düzeltildi | rls, auth |
| ALT-2 | Kullanıcıya ham veritabanı hatası gösterilmez. | Düzeltildi | auth |
| ALT-3 | Sayfalarda yalnızca kendi kodumuz çalışır; süper admin başka siteye gömülemez. | Düzeltildi (`.htaccess`). Apache dışı barındırmada başlıklar ayrıca girilmeli | Tarayıcı |
| ALT-4 | Mesajlar otomatik gider ve sağlayıcının kurallarına uyar. | Eksik: 24 saat dışındaki serbest metinler ulaşmayabilir, onaylı şablon gerekir. API sürümü v26.0 yapıldı, gerçek mesajla denenmedi | |
| ALT-5 | Testler canlı veriye dokunmaz. | Düzeltildi: `npm test` yalnızca ağsız testleri çalıştırır. Eski betik `npm run test:live` oldu, özel onay parametresi olmadan başlamaz | |
