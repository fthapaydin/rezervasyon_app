// İşletme ayarları ve modül katmanı testleri (ağ gerektirmez): npm run test:settings
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getClinicSettings, getClinicModules, getClinicSectorConfig, isTabEnabled, MODULES, SECTOR_LIST, SECTOR_PRESETS
} from '../shared/sectorUtils.js';
import { getClinicSchedule, isBreakSlot, isDayWorkingHour } from '../shared/scheduleUtils.js';
import { MESSAGE_TYPES, renderMessage } from '../shared/messageUtils.js';
import { getClinicLocations } from '../shared/sessionLocationUtils.js';

// Kayıtla açılan hesap: iki kolon da dolu gelir
const registered = (extra = {}) => ({
  work_start_time: '10:00',
  work_end_time: '23:59',
  working_schedule: { sector_type: 'hali_saha', active_days: ['Pzt', 'Cmt', 'Paz'], break_enabled: false, tenant_patient_ids: ['p1'] },
  working_days: { sector_type: 'hali_saha', active_days: ['Pzt', 'Cmt', 'Paz'], break_enabled: false },
  ...extra
});

test('Ayarlar ekranında kaydedilen sektör ve modüller geçerli olur', () => {
  const c = registered();
  c.working_days = { ...c.working_days, sector_type: 'berber', modules: { payments: false }, session_locations: ['Salonda'] };
  assert.equal(getClinicSectorConfig(c).sectorKey, 'berber');
  assert.equal(getClinicModules(c).payments, false);
  assert.equal(isTabEnabled(c, 'payments'), false);
  assert.equal(isTabEnabled(c, 'sessions'), true);
  assert.equal(getClinicLocations(c)[0].label, 'Salonda');
});

test('yalnızca working_schedule dolu olan hesap da okunur', () => {
  const c = { working_schedule: { sector_type: 'kort', modules: { reports: false } }, working_days: ['Pzt'] };
  assert.equal(getClinicSectorConfig(c).sectorKey, 'kort');
  assert.equal(getClinicModules(c).reports, false);
  assert.deepEqual(getClinicSettings(c).active_days, ['Pzt']);
});

test('gün gün saat girilmemişse açık günler ve mola ayarı yine de uygulanır', () => {
  const s = getClinicSchedule(registered());
  assert.equal(s.break_enabled, false);
  assert.equal(isBreakSlot('12:00', s), false);
  assert.equal(isDayWorkingHour('Cmt', '21:00', s), true, 'halı saha cumartesi akşamı açık');
  assert.equal(isDayWorkingHour('Sal', '21:00', s), false, 'salı kapalı');
});

test('ayarı hiç olmayan eski kayıt eskisi gibi davranır', () => {
  const s = getClinicSchedule({ working_days: ['Pzt', 'Cmt'], work_start_time: '08:00', work_end_time: '20:00' });
  assert.equal(s.break_enabled, true);
  assert.equal(s.days.Cmt.end, '16:00');
  assert.equal(s.days.Sal.active, false);
  assert.equal(getClinicSectorConfig({}).sectorKey, 'fizyoterapi');
});

test('Ayarlar ekranında girilen gün gün saatler kullanılır', () => {
  const c = registered();
  c.working_days = { ...c.working_days, days: { Pzt: { active: true, start: '14:00', end: '18:00' } } };
  const s = getClinicSchedule(c);
  assert.equal(isDayWorkingHour('Pzt', '10:00', s), false);
  assert.equal(isDayWorkingHour('Pzt', '15:00', s), true);
});

test('hizmet yeri seçenekleri iş türüne uyar', () => {
  const labels = (sector_type, session_locations) => getClinicLocations({ working_days: { sector_type, session_locations } }).map((l) => l.label);
  assert.deepEqual(labels('berber'), ['Yerinde']);
  assert.deepEqual(labels('hali_saha'), ['Yerinde']);
  assert.deepEqual(labels('fizyoterapi'), ['Yerinde', 'Evde', 'Uzaktan']);
  assert.deepEqual(labels('berber', ['klinik', 'online']), ['Yerinde', 'Uzaktan'], 'eski kısa adlar okunur ada çevrilir');
});

test('müşteri mesajları işletmenin adıyla ve kendi metniyle gider', () => {
  const v = { ad: 'Emre', tarih: '2026-12-26', saat: '14:00:00', hizmet: 'Saç kesimi', isletme: 'Yılmaz Kuaför' };
  const text = renderMessage('approval', v);
  assert.match(text, /Emre, 26 Aralık Cumartesi saat 14:00/);
  assert.match(text, /Yılmaz Kuaför$/);
  assert.doesNotMatch(renderMessage('approval', { ...v, hizmet: '' }), /Hizmet:/);
  assert.equal(renderMessage('reminder', v, { reminder: '{hasta_adi} {saat} {klinik_adi}' }), 'Emre 14:00 Yılmaz Kuaför');
  for (const m of MESSAGE_TYPES) assert.doesNotMatch(renderMessage(m.key, v), /klinik|seans|hasta|fizyotim|\{/i);
});

test('her sektör şablonu eksiksiz', () => {
  for (const s of SECTOR_LIST) {
    for (const key of ['shortLabel', 'clientSingular', 'clientPlural', 'staffSingular', 'staffPlural', 'serviceSingular', 'servicePlural', 'businessSingular']) {
      assert.ok(s[key], `${s.id}.${key}`);
    }
    assert.ok(s.sampleServices.length > 0, s.id);
    assert.ok(s.marketing.heroTitle && s.marketing.heroDesc, s.id);
    assert.equal(SECTOR_PRESETS[s.id], s);
    const modules = getClinicModules({ working_days: { sector_type: s.id } });
    assert.deepEqual(Object.keys(modules).sort(), MODULES.map((m) => m.key).sort());
  }
});
