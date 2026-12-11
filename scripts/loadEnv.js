// Supabase bilgilerini önce ortam değişkenlerinden, yoksa frontend/.env.local dosyasından okur.
// Koda gömülü anahtar kullanılmaz.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(here, '..', 'frontend', '.env.local');

if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

export const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
export const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY bulunamadı (ortam değişkeni veya frontend/.env.local).');
  process.exit(1);
}
