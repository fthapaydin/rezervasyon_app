// Süper admin doğrulama kodu için anahtar üretir: node scripts/totp-secret.js
const { randomBytes } = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// 256 değer 32 harfe eşit dağıldığı için kalan alma yanlılık yaratmaz
const secret = Array.from(randomBytes(32), (b) => ALPHABET[b % 32]).join('');

console.log(`Sunucunun .env dosyasına ekleyin:
SUPERADMIN_TOTP_SECRET=${secret}

Doğrulama uygulamasında "kurulum anahtarı gir" seçeneğine aynı anahtarı yazın (zamana dayalı, 6 hane).
Anahtarı parola yöneticinizde saklayın; telefon kaybolursa yeni anahtar üretip .env dosyasını değiştirin.`);
