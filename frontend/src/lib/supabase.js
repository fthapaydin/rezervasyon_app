import { createClient } from '@supabase/supabase-js';

// Anahtarlar yalnızca ortam değişkenlerinden okunur (.env.local veya hosting paneli).
// Koda gömülü yedek anahtar BİLEREK yok: bundle'a sızmasın, rotasyon tek yerden yapılsın.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error('VITE_SUPABASE_URL ve VITE_SUPABASE_ANON_KEY tanımlı değil. .env.example dosyasını .env.local olarak kopyalayıp doldurun.');
}

export const supabase = createClient(supabaseUrl, supabaseKey);
