// İşletme ayarları ve modül katmanı testleri (ağ gerektirmez): npm run test:settings
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getClinicSettings, getClinicModules, getClinicSectorConfig, isTabEnabled, MODULES, SECTOR_LIST, SECTOR_PRESETS
} from '../shared/sectorUtils.js';
import { getClinicSchedule, isBreakSlot, isDayWorkingHour } from '../shared/scheduleUtils.js';
import { findConflict, freeStaff, slotRange, splitConflicts } from '../shared/conflictUtils.js';
import { MESSAGE_TYPES, renderMessage } from '../shared/messageUtils.js';
import { encodeSessionNotes, getClinicLocations, getSessionLocation } from '../shared/sessionLocationUtils.js';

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

const treatments = [{ id: 'uzun', duration_minutes: 60 }, { id: 'kisa', duration_minutes: 30 }];
const appt = (time, extra = {}) => ({ id: time, patient_id: 'm1', therapist_id: 'p1', treatment_id: 'uzun', session_date: '2026-12-26', session_time: `${time}:00`, status: 'bekliyor', ...extra });

test('çakışma randevunun süresine göre bulunur', () => {
  const day = [appt('14:00')];
  const at = (time, extra) => findConflict(appt(time, { id: 'yeni', patient_id: 'm2', treatment_id: 'kisa', ...extra }), day, treatments);
  assert.deepEqual([at('14:30').type, at('14:30').from, at('14:30').to], ['staff', '14:00', '15:00']);
  assert.ok(at('13:45'));
  assert.equal(at('13:30'), null);
  assert.equal(at('15:00'), null);
  assert.ok(at('13:30', { treatment_id: 'uzun' }), 'uzun hizmet sonraki randevuya taşar');
  assert.ok(at('13:30', { treatment_id: 'silinmis' }), 'süresi bilinmeyen hizmet 60 dk sayılır');
  assert.equal(at('14:30', { therapist_id: 'p2' }), null);
  assert.equal(at('14:30', { therapist_id: 'p2', patient_id: 'm1' }).type, 'client');
  assert.equal(findConflict(appt('14:15', { id: '14:00' }), day, treatments), null, 'kendisiyle çakışmaz');
  assert.equal(findConflict(appt('14:30', { id: 'x' }), [appt('14:00', { status: 'iptal' })], treatments), null);
  assert.ok(findConflict(appt('00:00', { id: 'x', session_date: '2026-12-27' }), [appt('23:30')], treatments), 'gece yarısı');
});

test('toplu eklemede çakışanlar ayrılır', () => {
  const rows = [appt('14:30', { id: undefined }), appt('16:00', { id: undefined }), appt('16:30', { id: undefined })];
  const { accepted, skipped } = splitConflicts(rows, [appt('14:00')], treatments);
  assert.deepEqual([accepted.length, skipped.length], [1, 2]);
});

test('randevu sitesi boş personeli süreye göre bulur', () => {
  const range = slotRange(appt('14:30', { treatment_id: 'kisa' }), treatments);
  assert.deepEqual(freeStaff(range, ['p1', 'p2'], [appt('14:00')], treatments), ['p2']);
  assert.deepEqual(freeStaff(range, ['p1'], [appt('14:00')], treatments), []);
  assert.deepEqual(freeStaff(range, ['p1'], [appt('14:00', { therapist_id: null })], treatments), []);
  assert.deepEqual(freeStaff(range, ['p1', 'p2'], [appt('14:00', { status: 'iptal' })], treatments), ['p1', 'p2']);
});

test('yer etiketi seçim yapılmasa da doğru yazılır ve okunur', () => {
  assert.equal(encodeSessionNotes('', undefined), '[Yer: Yerinde]');
  assert.equal(getSessionLocation({ notes: encodeSessionNotes('not', 'klinik') }), 'klinik');
  assert.equal(getSessionLocation({ notes: encodeSessionNotes('not', 'evde') }), 'evde');
  assert.equal(getSessionLocation({ notes: 'x [Yer: undefined]' }), 'klinik');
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
