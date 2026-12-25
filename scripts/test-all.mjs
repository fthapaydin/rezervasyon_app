// Günlük testler: hiçbiri ağa ya da canlı veritabanına bağlanmaz.  Kullanım: npm test
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const suites = [
  ['Ortak dosyalar eşit mi', '.', ['scripts/sync-shared.mjs', '--check']],
  ['Ayar, takvim ve borç kuralları', '.', ['--test', 'scripts/test-settings.mjs']],
  ['Veritabanı yetkileri (bellekte)', 'supabase/tests', ['rls.test.mjs']],
  ['Giriş ve oturum (sahte veritabanı)', 'backend', ['tests/auth.smoke.js']]
];

const failed = suites.filter(([name, dir, args]) => {
  console.log(`\n=== ${name}`);
  return spawnSync(process.execPath, args, { cwd: resolve(root, dir), stdio: 'inherit' }).status !== 0;
}).map(([name]) => name);

console.log(failed.length ? `\nBAŞARISIZ: ${failed.join(', ')}` : '\nBÜTÜN TESTLER GEÇTİ');
process.exit(failed.length ? 1 : 0);
