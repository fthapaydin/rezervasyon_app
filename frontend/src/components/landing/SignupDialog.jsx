import { useState } from 'react';
import Dialog from './Dialog';
import { Field, FormError, PasswordField, onlyPhone } from './fields';
import { SECTOR_LIST, SECTOR_PRESETS, setMarketingSectorKey } from '../../lib/sectorUtils';
import { registerSelfServeClinic } from '../../lib/tenantIsolation';

const ALL_TABS = ['dashboard', 'requests', 'sessions', 'patients', 'treatments', 'staff', 'payments', 'reports', 'settings'];

export default function SignupDialog({ initialSector, onClose, onLogin, onShowLogin }) {
  const [form, setForm] = useState({
    sector_type: initialSector, clinic_name: '', owner_name: '', phone: '', email: '', city: '', password: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const set = (key, clean = (v) => v) => (e) => {
    const value = clean(e.target.value);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const preset = SECTOR_PRESETS[form.sector_type] || SECTOR_PRESETS.genel;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const clinic = await registerSelfServeClinic(form);
      setMarketingSectorKey(form.sector_type);
      localStorage.setItem('fizyo_clinic', JSON.stringify(clinic));
      localStorage.setItem('fizyo_active_user', JSON.stringify({
        is_owner: true,
        role: 'admin',
        full_name: clinic.owner_name || form.owner_name,
        email: clinic.email,
        clinic_id: clinic.id,
        allowed_tabs: ALL_TABS
      }));
      onLogin(clinic);
    } catch (err) {
      setError(err.message || 'Hesap açılamadı. Lütfen tekrar deneyin.');
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      wide
      title="Hesap açın"
      description="14 gün ücretsiz, kart bilgisi istemiyoruz."
      onClose={onClose}
      locked={submitting}
    >
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-4">
        {error && <div className="sm:col-span-2"><FormError>{error}</FormError></div>}
        <Field
          as="select"
          className="sm:col-span-2"
          label="Ne iş yapıyorsunuz?"
          hint="Panelin dili ve örnek hizmetler buna göre gelir. Sonradan değiştirebilirsiniz."
          value={form.sector_type}
          onChange={set('sector_type')}
        >
          {SECTOR_LIST.map((s) => <option key={s.id} value={s.id}>{s.shortLabel}</option>)}
        </Field>
        <Field label="İşletme adı" required placeholder={preset.marketing.demoBusinessPlaceholder} value={form.clinic_name} onChange={set('clinic_name')} />
        <Field label="Adınız soyadınız" required autoComplete="name" value={form.owner_name} onChange={set('owner_name')} />
        <Field label="Telefon" type="tel" required autoComplete="tel" placeholder="05XX XXX XX XX" value={form.phone} onChange={set('phone', onlyPhone)} />
        <Field label="Şehir" required value={form.city} onChange={set('city')} />
        <Field label="E-posta" type="email" required autoComplete="email" value={form.email} onChange={set('email')} />
        <PasswordField label="Şifre (en az 8 karakter)" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} />
        <button type="submit" disabled={submitting} className="sm:col-span-2 h-11 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60">
          {submitting ? 'Hesabınız hazırlanıyor…' : 'Hesabı aç'}
        </button>
      </form>
      <p className="mt-5 text-[13px] text-gray-500">
        Zaten hesabınız var mı?{' '}
        <button type="button" onClick={onShowLogin} disabled={submitting} className="font-medium text-emerald-700 hover:underline cursor-pointer">Giriş yapın</button>
      </p>
    </Dialog>
  );
}
