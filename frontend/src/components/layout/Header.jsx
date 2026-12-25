import { useState, useRef, useEffect } from 'react';
import { bookingUrlFor } from '../../lib/bookingUrl';
import axios from 'axios';
import {
  RefreshCw, Link2, QrCode, Megaphone, Bell, Volume2, ExternalLink, KeyRound,
  LogOut, ChevronDown, X, Eye, EyeOff, Moon, Sun, Globe
} from 'lucide-react';
import { MobileMenuButton } from './Sidebar';
import QRCodeModal from '../QRCodeModal';
import { useToast } from '../ui/Toast';
import { playNotificationSound } from '../../lib/notificationSound';
import { API_URL } from '../../lib/api';
import { storeSession } from '../../lib/session';
import { getClinicSectorConfig } from '../../lib/sectorUtils';


function useClickOutside(ref, open, close) {
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) close();
    };
    const onKey = (e) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, open, close]);
}

function IconButton({ label, onClick, children, disabled, isDark }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`h-9 w-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 ${
        isDark ? 'text-gray-300 hover:bg-gray-800' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
      }`}
    >
      {children}
    </button>
  );
}

function MenuItem({ icon: Icon, children, onClick, href, tone = 'default' }) {
  const cls = `w-full text-left px-3 py-2 rounded-lg text-[13px] flex items-center gap-2.5 transition-colors cursor-pointer ${
    tone === 'danger' ? 'text-red-600 hover:bg-red-50' : 'text-gray-700 hover:bg-gray-100'
  }`;
  const inner = (
    <>
      <Icon size={15} className={tone === 'danger' ? 'text-red-500' : 'text-gray-400'} />
      <span>{children}</span>
    </>
  );
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={cls} onClick={onClick}>{inner}</a>
  ) : (
    <button type="button" className={cls} onClick={onClick}>{inner}</button>
  );
}

export default function Header({
  title,
  subtitle,
  clinic,
  activeUser,
  onRefresh,
  onMenuClick,
  onLogout,
  onOpenAnnouncements,
  pendingCount = 0,
  onNavigateToRequests,
  isDark = false,
  onToggleDark
}) {
  const { toast } = useToast();
  const sector = getClinicSectorConfig(clinic);
  const [showQRModal, setShowQRModal] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [openMenu, setOpenMenu] = useState(null); // 'booking' | 'user' | null
  const [showPasswordModal, setShowPasswordModal] = useState(false);

  const bookingRef = useRef(null);
  const userRef = useRef(null);
  const closeMenu = () => setOpenMenu(null);
  useClickOutside(bookingRef, openMenu === 'booking', closeMenu);
  useClickOutside(userRef, openMenu === 'user', closeMenu);

  const bookingUrl = bookingUrlFor(clinic);

  const handleCopyLink = async () => {
    closeMenu();
    try {
      await navigator.clipboard.writeText(bookingUrl);
      toast.success('Randevu sayfanızın bağlantısı kopyalandı.', 'Kopyalandı');
    } catch {
      toast.info(bookingUrl, 'Bağlantı');
    }
  };

  const handleRefreshClick = async () => {
    setIsRefreshing(true);
    try {
      if (onRefresh) await onRefresh();
    } finally {
      setTimeout(() => setIsRefreshing(false), 400);
    }
  };

  const handleTestSound = () => {
    closeMenu();
    playNotificationSound();
    toast.info('Yeni randevu geldiğinde bu ses çalar.', 'Bildirim sesi');
  };

  const userDisplayName = activeUser?.full_name || clinic?.owner_name || clinic?.name || 'Kullanıcı';
  const userRole = activeUser?.role || 'admin';
  const roleLabel = userRole === 'therapist' ? sector.staffSingular : userRole === 'secretary' ? 'Sekreter' : 'Yönetici';
  const avatarColor = activeUser?.color || (userRole === 'admin' ? 'var(--color-gray-700)' : 'var(--color-emerald-600)');

  const menuPanel = `absolute right-0 mt-2 rounded-xl border p-1.5 z-50 shadow-lg ${isDark ? 'bg-gray-900 border-gray-700' : 'bg-white border-gray-200'}`;

  return (
    <>
      <header className={`h-16 border-b px-4 md:px-8 flex items-center justify-between gap-4 shrink-0 select-none ${isDark ? 'bg-gray-900 border-gray-800' : 'bg-white border-gray-200'}`}>
        <div className="flex items-center min-w-0">
          <MobileMenuButton onClick={onMenuClick} />
          <div className="min-w-0">
            <h1 className={`text-[16px] font-semibold leading-tight truncate ${isDark ? 'text-gray-100' : 'text-gray-900'}`}>{title}</h1>
            {subtitle && <p className="text-[12px] mt-0.5 text-gray-500 hidden sm:block truncate">{subtitle}</p>}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {pendingCount > 0 && (
            <button
              type="button"
              onClick={onNavigateToRequests}
              className="h-9 px-3 mr-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 whitespace-nowrap text-[13px] font-medium flex items-center gap-2 cursor-pointer transition-colors"
              title="Onay bekleyen randevu talepleri"
            >
              <Bell size={14} />
              <span>{pendingCount} talep bekliyor</span>
            </button>
          )}

          {clinic && (
            <div className="relative hidden sm:block" ref={bookingRef}>
              <button
                type="button"
                onClick={() => setOpenMenu(openMenu === 'booking' ? null : 'booking')}
                aria-expanded={openMenu === 'booking'}
                className={`h-9 px-3 rounded-lg border text-[13px] flex items-center gap-2 cursor-pointer transition-colors ${
                  isDark ? 'border-gray-700 text-gray-200 hover:bg-gray-800' : 'border-gray-200 text-gray-700 hover:bg-gray-50'
                }`}
              >
                <Globe size={14} className="text-gray-400" />
                <span className="hidden xl:inline whitespace-nowrap">Randevu sayfası</span>
                <ChevronDown size={14} className="text-gray-400" />
              </button>
              {openMenu === 'booking' && (
                <div className={`${menuPanel} w-60`}>
                  <MenuItem icon={ExternalLink} href={bookingUrl} onClick={closeMenu}>Sayfayı aç</MenuItem>
                  <MenuItem icon={Link2} onClick={handleCopyLink}>Bağlantıyı kopyala</MenuItem>
                  <MenuItem icon={QrCode} onClick={() => { closeMenu(); setShowQRModal(true); }}>Karekod (QR) çıktısı</MenuItem>
                </div>
              )}
            </div>
          )}

          {onOpenAnnouncements && (
            <IconButton label="Duyurular" onClick={onOpenAnnouncements} isDark={isDark}>
              <Megaphone size={16} />
            </IconButton>
          )}

          {onToggleDark && (
            <IconButton label={isDark ? 'Açık tema' : 'Koyu tema'} onClick={onToggleDark} isDark={isDark}>
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </IconButton>
          )}

          <IconButton label="Verileri yenile" onClick={handleRefreshClick} disabled={isRefreshing} isDark={isDark}>
            <RefreshCw size={15} className={isRefreshing ? 'animate-spin' : ''} />
          </IconButton>

          <div className="relative ml-1" ref={userRef}>
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'user' ? null : 'user')}
              aria-expanded={openMenu === 'user'}
              className={`h-9 pl-1 pr-2 rounded-lg flex items-center gap-2 cursor-pointer transition-colors ${isDark ? 'hover:bg-gray-800' : 'hover:bg-gray-100'}`}
              title={`${userDisplayName} · ${roleLabel}`}
            >
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[12px] font-semibold shrink-0"
                style={{ backgroundColor: avatarColor }}
              >
                {userDisplayName.charAt(0).toLocaleUpperCase('tr-TR')}
              </span>
              <span className="text-left hidden lg:block max-w-[140px]">
                <span className={`block text-[13px] font-medium truncate leading-tight ${isDark ? 'text-gray-100' : 'text-gray-800'}`}>{userDisplayName}</span>
                <span className="block text-[11px] text-gray-500 truncate">{roleLabel}</span>
              </span>
              <ChevronDown size={14} className="text-gray-400" />
            </button>

            {openMenu === 'user' && (
              <div className={`${menuPanel} w-60`}>
                <div className="px-3 py-2 mb-1 border-b border-gray-100">
                  <p className="text-[13px] font-medium text-gray-900 truncate">{userDisplayName}</p>
                  <p className="text-[12px] text-gray-500 truncate">{activeUser?.email || clinic?.email}</p>
                </div>
                <MenuItem icon={KeyRound} onClick={() => { closeMenu(); setShowPasswordModal(true); }}>Şifremi değiştir</MenuItem>
                <MenuItem icon={Volume2} onClick={handleTestSound}>Bildirim sesini dene</MenuItem>
                <div className="my-1 border-t border-gray-100" />
                <MenuItem icon={LogOut} tone="danger" onClick={() => { closeMenu(); onLogout?.(); }}>Çıkış yap</MenuItem>
              </div>
            )}
          </div>
        </div>
      </header>

      {showQRModal && <QRCodeModal clinic={clinic} onClose={() => setShowQRModal(false)} />}

      {showPasswordModal && (
        <PasswordModal
          isDemo={Boolean(clinic?.is_demo_sandbox)}
          userName={userDisplayName}
          onClose={() => setShowPasswordModal(false)}
          toast={toast}
        />
      )}
    </>
  );
}

function PasswordField({ label, value, onChange, autoComplete, placeholder }) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="block">
      <span className="block text-[13px] font-medium text-gray-700 mb-1.5">{label}</span>
      <span className="relative block">
        <input
          type={visible ? 'text' : 'password'}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          className="input-field pr-10"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 cursor-pointer"
          aria-label={visible ? 'Şifreyi gizle' : 'Şifreyi göster'}
        >
          {visible ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </span>
    </label>
  );
}

// Şifre backend'de, mevcut şifre doğrulanarak bcrypt ile güncellenir (Faz 1).
function PasswordModal({ isDemo, userName, onClose, toast }) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (isDemo) {
      toast.info('Demo hesabında şifre değiştirilemez.', 'Demo');
      return;
    }
    if (form.next.length < 8) {
      toast.warning('Yeni şifre en az 8 karakter olmalı.', 'Şifre kısa');
      return;
    }
    if (form.next !== form.confirm) {
      toast.warning('Yeni şifre ile tekrarı aynı değil.', 'Şifreler uyuşmuyor');
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await axios.put(`${API_URL}/auth/password`, { current_password: form.current, new_password: form.next });
      storeSession(data); // eski oturumlar düşer; bu cihaz yeni oturumla devam eder
      toast.success('Şifreniz güncellendi.', 'Tamam');
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Şifre güncellenemedi.', 'Hata');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-gray-900/40" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
        <div className="flex items-start justify-between mb-5">
          <div>
            <h3 className="text-[16px] font-semibold text-gray-900">Şifremi değiştir</h3>
            <p className="text-[13px] text-gray-500 mt-0.5">{userName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Kapat" className="p-1.5 -mr-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <PasswordField label="Mevcut şifre" value={form.current} onChange={(v) => setForm({ ...form, current: v })} autoComplete="current-password" />
          <PasswordField label="Yeni şifre" value={form.next} onChange={(v) => setForm({ ...form, next: v })} autoComplete="new-password" placeholder="En az 8 karakter" />
          <PasswordField label="Yeni şifre (tekrar)" value={form.confirm} onChange={(v) => setForm({ ...form, confirm: v })} autoComplete="new-password" />

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="h-10 px-4 rounded-lg text-[13px] font-medium text-gray-600 hover:bg-gray-100 cursor-pointer">
              Vazgeç
            </button>
            <button type="submit" disabled={submitting} className="h-10 px-5 rounded-lg text-[13px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer">
              {submitting ? 'Kaydediliyor…' : 'Şifreyi güncelle'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
