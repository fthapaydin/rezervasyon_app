import { useState } from 'react';
import Dialog from './Dialog';
import { Field, FormError, PasswordField } from './fields';
import { loginWithPassword } from '../../lib/session';

export default function LoginDialog({ onClose, onLogin, onSignup }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Giriş yalnızca backend'de doğrulanır (bcrypt + hesap kilidi)
  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const session = await loginWithPassword(email, password);
      onLogin(session.clinic);
    } catch (err) {
      setError(err.message || 'E-posta veya şifre hatalı.');
      setLoading(false);
    }
  };

  return (
    <Dialog title="Giriş yap" onClose={onClose} locked={loading}>
      <form onSubmit={submit} className="space-y-4">
        <FormError>{error}</FormError>
        <Field label="E-posta" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        <PasswordField label="Şifre" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit" disabled={loading} className="w-full h-11 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60">
          {loading ? 'Giriş yapılıyor…' : 'Giriş yap'}
        </button>
      </form>
      <p className="mt-5 text-[13px] text-gray-500">
        Hesabınız yok mu?{' '}
        <button type="button" onClick={onSignup} disabled={loading} className="font-medium text-emerald-700 hover:underline cursor-pointer">Ücretsiz deneyin</button>
      </p>
    </Dialog>
  );
}
