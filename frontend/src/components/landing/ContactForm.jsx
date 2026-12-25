import { useState } from 'react';
import { Field, FormError, onlyPhone } from './fields';
import { supabase } from '../../lib/supabase';
import { saveNewDemoRequest } from '../../lib/demoRequestsUtils';

const EMPTY = { full_name: '', clinic_name: '', phone: '', email: '', city: '', plan: '14-gun-deneme', notes: '' };

export default function ContactForm({ sector, contactEmail }) {
  const [form, setForm] = useState(EMPTY);
  const [state, setState] = useState('idle'); // idle | sending | sent | failed
  const set = (key, clean = (v) => v) => (e) => {
    const value = clean(e.target.value);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setState('sending');
    try {
      const notes = [`İş türü: ${sector.shortLabel}`, form.notes.trim()].filter(Boolean).join('\n');
      await saveNewDemoRequest(supabase, { ...form, notes });
      setState('sent');
    } catch (err) {
      console.error('Talep kaydedilemedi:', err);
      setState('failed');
    }
  };

  if (state === 'sent') {
    return (
      <div role="status" className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-8">
        <h3 className="text-lg font-semibold text-gray-900">Teşekkürler, mesajınız bize ulaştı.</h3>
        <p className="mt-2 text-sm text-gray-600">Sizi {form.phone} numarasından arayacağız.</p>
        <button type="button" onClick={() => { setForm(EMPTY); setState('idle'); }} className="mt-5 text-sm font-medium text-emerald-700 hover:underline cursor-pointer">
          Yeni mesaj yaz
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-8 grid sm:grid-cols-2 gap-4">
      {state === 'failed' && (
        <div className="sm:col-span-2">
          <FormError>Mesajınız gönderilemedi. Biraz sonra tekrar deneyin ya da {contactEmail} adresine yazın.</FormError>
        </div>
      )}
      <Field label="Adınız soyadınız" required autoComplete="name" value={form.full_name} onChange={set('full_name')} />
      <Field label="İşletme adı" required placeholder={sector.marketing.demoBusinessPlaceholder} value={form.clinic_name} onChange={set('clinic_name')} />
      <Field label="Telefon" type="tel" required autoComplete="tel" placeholder="05XX XXX XX XX" value={form.phone} onChange={set('phone', onlyPhone)} />
      <Field label="E-posta (isteğe bağlı)" type="email" autoComplete="email" value={form.email} onChange={set('email')} />
      <Field as="textarea" rows={3} className="sm:col-span-2" label="Eklemek istedikleriniz" placeholder="Kaç kişi çalışıyorsunuz, şu an randevuları nasıl tutuyorsunuz?" value={form.notes} onChange={set('notes')} />
      <button type="submit" disabled={state === 'sending'} className="sm:col-span-2 sm:justify-self-start h-11 px-6 rounded-lg bg-gray-900 hover:bg-gray-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-60">
        {state === 'sending' ? 'Gönderiliyor…' : 'Gönder'}
      </button>
    </form>
  );
}
