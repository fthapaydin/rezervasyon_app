import { useState } from 'react';
import { Menu, X, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { getClinicSectorConfig } from '../../lib/sectorUtils';
import { visibleNavigation } from '../../lib/navigation';

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  const pick = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || 'İ').slice(0, 2);
  return pick.toLocaleUpperCase('tr-TR');
}

export default function Sidebar({ activeTab, setActiveTab, mobileOpen, setMobileOpen, onLogout, pendingCount = 0, clinic, activeUser, isDark = false }) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('fizyo_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const sector = getClinicSectorConfig(clinic);
  const navGroups = visibleNavigation(clinic, activeUser);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('fizyo_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  };

  const userName = activeUser?.full_name || clinic?.owner_name || 'Yönetici';
  const userSub = activeUser?.title
    || (activeUser?.role === 'therapist' ? sector.staffSingular : activeUser?.role === 'secretary' ? 'Sekreter' : 'Yönetici');

  const surface = isDark ? 'bg-gray-900 border-gray-800' : 'bg-white border-gray-200';
  const muted = isDark ? 'text-gray-500' : 'text-gray-400';

  const renderContent = (isCollapsed, isMobile = false) => (
    <>
      {/* İşletme */}
      <div className={`h-16 flex items-center shrink-0 ${isCollapsed ? 'justify-center px-2' : 'justify-between pl-4 pr-2'}`}>
        <button
          type="button"
          onClick={isCollapsed ? toggleCollapse : undefined}
          className={`flex items-center gap-2.5 min-w-0 ${isCollapsed ? 'cursor-pointer' : 'cursor-default'}`}
          title={isCollapsed ? 'Menüyü genişlet' : undefined}
        >
          {clinic?.logo_url ? (
            <img src={clinic.logo_url} alt="" className="w-8 h-8 rounded-lg object-contain border border-gray-200 shrink-0" />
          ) : (
            <span className="w-8 h-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center text-[12px] font-semibold shrink-0">
              {initials(clinic?.name)}
            </span>
          )}
          {!isCollapsed && (
            <span className="min-w-0 text-left">
              <span className={`block text-[14px] font-semibold truncate leading-tight ${isDark ? 'text-gray-100' : 'text-gray-900'}`}>
                {clinic?.name || 'İşletmem'}
              </span>
              <span className={`block text-[11px] truncate ${muted}`}>{sector.shortLabel}</span>
            </span>
          )}
        </button>

        {!isCollapsed && (
          isMobile ? (
            <button type="button" onClick={() => setMobileOpen(false)} aria-label="Menüyü kapat" className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer">
              <X size={18} />
            </button>
          ) : (
            <button type="button" onClick={toggleCollapse} title="Menüyü daralt" aria-label="Menüyü daralt" className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 cursor-pointer">
              <PanelLeftClose size={16} />
            </button>
          )
        )}
      </div>

      {/* Bölümler */}
      <nav className={`flex-1 ${isCollapsed ? 'px-2 py-2 space-y-1 overflow-visible' : 'px-3 py-2 space-y-5 overflow-y-auto'}`}>
        {navGroups.map((group, gIdx) => (
          <div key={group.title || `g${gIdx}`} className="space-y-0.5">
            {!isCollapsed && group.title && (
              <div className={`px-3 pb-1 text-[12px] font-medium select-none ${muted}`}>{group.title}</div>
            )}
            {isCollapsed && gIdx > 0 && <div className="my-2 mx-2 border-t border-gray-100" />}

            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const badge = item.id === 'requests' && pendingCount > 0 ? (pendingCount > 9 ? '9+' : String(pendingCount)) : null;

              const activeCls = isDark ? 'bg-gray-800 text-gray-50' : 'bg-gray-100 text-gray-900';
              const idleCls = isDark ? 'text-gray-400 hover:bg-gray-800/60 hover:text-gray-100' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900';

              return (
                <div key={item.id} className="relative group">
                  <button
                    type="button"
                    onClick={() => { setActiveTab(item.id); if (isMobile) setMobileOpen(false); }}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative flex items-center cursor-pointer transition-colors ${isActive ? activeCls : idleCls} ${
                      isCollapsed ? 'w-10 h-10 mx-auto justify-center rounded-lg' : 'w-full gap-3 px-3 h-9 rounded-lg text-[14px]'
                    } ${isActive ? 'font-medium' : ''}`}
                  >
                    <Icon size={17} strokeWidth={isActive ? 2 : 1.75} className={isActive ? 'text-emerald-700' : muted} />
                    {!isCollapsed && <span className="flex-1 text-left truncate">{item.label}</span>}
                    {badge && (
                      <span className={`${isCollapsed ? 'absolute -top-0.5 -right-0.5' : ''} min-w-5 h-5 px-1.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold flex items-center justify-center`}>
                        {badge}
                      </span>
                    )}
                  </button>

                  {isCollapsed && (
                    <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-2.5 py-1.5 bg-gray-900 text-white text-[12px] rounded-md whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 transition-opacity z-50">
                      {item.label}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Kullanıcı */}
      <div className={`border-t shrink-0 ${isDark ? 'border-gray-800' : 'border-gray-100'} ${isCollapsed ? 'p-2 flex flex-col items-center gap-1' : 'p-3'}`}>
        {isCollapsed ? (
          <>
            <button type="button" onClick={toggleCollapse} title="Menüyü genişlet" aria-label="Menüyü genişlet" className="w-10 h-10 rounded-lg text-gray-400 hover:bg-gray-100 flex items-center justify-center cursor-pointer">
              <PanelLeftOpen size={16} />
            </button>
            <button type="button" onClick={onLogout} title="Çıkış yap" aria-label="Çıkış yap" className="w-10 h-10 rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 flex items-center justify-center cursor-pointer">
              <LogOut size={16} />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-2.5">
            <span
              className="w-8 h-8 rounded-full text-white text-[12px] font-semibold flex items-center justify-center shrink-0"
              style={{ backgroundColor: activeUser?.color || 'var(--color-gray-600)' }}
            >
              {initials(userName)}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[13px] font-medium truncate leading-tight ${isDark ? 'text-gray-100' : 'text-gray-800'}`}>{userName}</span>
              <span className={`block text-[12px] truncate ${muted}`}>{userSub}</span>
            </span>
            <button type="button" onClick={onLogout} title="Çıkış yap" aria-label="Çıkış yap" className="p-2 rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 cursor-pointer">
              <LogOut size={16} />
            </button>
          </div>
        )}
      </div>
    </>
  );

  return (
    <>
      <aside className={`hidden md:flex min-h-screen border-r flex-col shrink-0 select-none z-30 transition-[width] duration-200 ${surface} ${
        collapsed ? 'w-[68px] overflow-visible' : 'w-[240px] overflow-hidden'
      }`}>
        {renderContent(collapsed, false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-gray-900/40" onClick={() => setMobileOpen(false)} />
          <aside className={`absolute left-0 top-0 bottom-0 w-[272px] flex flex-col shadow-xl ${surface}`}>
            {renderContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}

export function MobileMenuButton({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Menüyü aç"
      className="md:hidden w-9 h-9 rounded-lg border border-gray-200 bg-white flex items-center justify-center text-gray-600 hover:bg-gray-50 mr-3 cursor-pointer"
    >
      <Menu size={18} />
    </button>
  );
}
