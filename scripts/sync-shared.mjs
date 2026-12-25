// Ortak dosyaları (tasarım dili ve sektör/modül şablonları) üç uygulamaya kopyalar.
// Kullanım:  node scripts/sync-shared.mjs          → kopyalar
//            node scripts/sync-shared.mjs --check  → farklı olan varsa hata verir (CI için)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Kardeş depo bir ya da iki üst klasörde olabilir (superadmin, fizyotim/ klasörünün dışında duruyor).
const sibling = (name) =>
  [resolve(root, '..', name), resolve(root, '../..', name)].find((dir) => existsSync(dir)) ?? resolve(root, '..', name);

const targets = [
  { from: 'shared/theme.css', to: [
    resolve(root, 'frontend/src/styles/theme.css'),
    resolve(sibling('fizyo-booking'), 'src/styles/theme.css'),
    resolve(sibling('fizyo-superadmin'), 'src/styles/theme.css'),
  ] },
  { from: 'shared/sectorUtils.js', to: [
    resolve(root, 'frontend/src/lib/sectorUtils.js'),
    resolve(sibling('fizyo-booking'), 'src/lib/sectorUtils.js'),
    resolve(sibling('fizyo-superadmin'), 'src/lib/sectorUtils.js'),
  ] },
  { from: 'shared/scheduleUtils.js', to: [
    resolve(root, 'frontend/src/lib/scheduleUtils.js'),
    resolve(sibling('fizyo-booking'), 'src/lib/scheduleUtils.js'),
  ] },
  { from: 'shared/conflictUtils.js', to: [
    resolve(root, 'frontend/src/lib/conflictUtils.js'),
    resolve(sibling('fizyo-booking'), 'src/lib/conflictUtils.js'),
  ] },
  { from: 'shared/sessionLocationUtils.js', to: [
    resolve(root, 'frontend/src/lib/sessionLocationUtils.js'),
    resolve(sibling('fizyo-booking'), 'src/lib/sessionLocationUtils.js'),
  ] },
  // Backend CommonJS olduğu için .mjs uzantısıyla kopyalanır ve import() ile yüklenir
  { from: 'shared/messageUtils.js', to: [
    resolve(root, 'frontend/src/lib/messageUtils.js'),
    resolve(root, 'backend/lib/messageUtils.mjs'),
  ] },
];

const check = process.argv.includes('--check');
let drift = 0;
let skipped = 0;
for (const { from, to } of targets) {
  const header = from.endsWith('.css')
    ? `/* OTOMATİK KOPYA — kaynak: rezervasyon_app/${from}. Burada düzenlemeyin. */\n`
    : `// OTOMATİK KOPYA — kaynak: rezervasyon_app/${from}. Burada düzenlemeyin.\n`;
  const body = header + readFileSync(resolve(root, from), 'utf8');
  for (const dest of to) {
    if (!existsSync(resolve(dest, '..', '..'))) { console.warn(`atlandı (depo yok): ${dest}`); skipped++; continue; }
    const current = existsSync(dest) ? readFileSync(dest, 'utf8') : null;
    if (current === body) continue;
    drift++;
    if (check) { console.error(`farklı: ${dest}`); continue; }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
    console.log(`yazıldı: ${dest}`);
  }
}
if (check && drift) process.exit(1);
if (!drift) console.log(skipped ? `bulunan depolar güncel, ${skipped} hedef atlandı` : 'hepsi güncel');
