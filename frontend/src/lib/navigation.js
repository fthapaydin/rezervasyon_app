import {
  LayoutGrid, Inbox, CalendarDays, Users, Layers, UserCheck, Wallet, BarChart3, Settings as SettingsIcon
} from 'lucide-react';
import { getClinicSectorConfig, isTabEnabled } from './sectorUtils';

/**
 * Paneldeki tüm bölümler tek yerde tanımlanır. Menü, sayfa başlıkları ve
 * modül/rol filtresi buradan beslenir; sektör terimleri (Hasta/Müşteri/Üye …)
 * sectorUtils'ten gelir.
 */
export function buildNavigation(clinic) {
  const s = getClinicSectorConfig(clinic);
  const calendarLabel = s.sessionPlural && s.sessionPlural !== 'Randevular' ? s.sessionPlural : 'Takvim';

  return [
    {
      title: null,
      items: [
        { id: 'dashboard', label: 'Özet', icon: LayoutGrid, subtitle: `${s.businessSingular} genel görünümü` },
        { id: 'requests', label: 'Randevu talepleri', icon: Inbox, subtitle: 'Online gelen talepleri onaylayın veya reddedin' },
        { id: 'sessions', label: calendarLabel, icon: CalendarDays, subtitle: 'Haftalık takvim' }
      ]
    },
    {
      title: s.navSectionTitle || 'İşletme',
      items: [
        { id: 'patients', label: s.clientPlural, title: s.clientManagementTitle, icon: Users, subtitle: s.clientSubtitle },
        { id: 'treatments', label: s.servicePlural, icon: Layers, subtitle: s.serviceSubtitle },
        { id: 'staff', label: s.staffPlural, icon: UserCheck, subtitle: s.staffSubtitle }
      ]
    },
    {
      title: 'Finans',
      items: [
        { id: 'payments', label: 'Ödemeler', icon: Wallet, subtitle: 'Tahsilatlar ve açık bakiyeler' },
        { id: 'reports', label: 'Raporlar', icon: BarChart3, subtitle: 'Gelir, doluluk ve ekip istatistikleri' }
      ]
    },
    {
      title: null,
      items: [
        { id: 'settings', label: 'Ayarlar', title: `${s.businessSingular} ayarları`, icon: SettingsIcon, subtitle: 'Bilgiler, çalışma saatleri ve modüller' }
      ]
    }
  ];
}

/** Modül ve kullanıcı yetkisine göre filtrelenmiş menü. */
export function visibleNavigation(clinic, activeUser) {
  const restrict = activeUser && activeUser.role !== 'admin' && Array.isArray(activeUser.allowed_tabs);
  return buildNavigation(clinic)
    .map((g) => ({
      ...g,
      items: g.items.filter((it) => isTabEnabled(clinic, it.id) && (!restrict || activeUser.allowed_tabs.includes(it.id)))
    }))
    .filter((g) => g.items.length > 0);
}

export function getTabMeta(clinic, tabId) {
  for (const g of buildNavigation(clinic)) {
    const it = g.items.find((i) => i.id === tabId);
    if (it) return { title: it.title || it.label, subtitle: it.subtitle };
  }
  return { title: 'Özet', subtitle: '' };
}
