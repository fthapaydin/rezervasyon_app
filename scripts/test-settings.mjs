// İşletme ayarları ve modül katmanı testleri (ağ gerektirmez): npm run test:settings
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getClinicSettings, getClinicModules, getClinicSectorConfig, isTabEnabled, MODULES,
  SECTOR_LIST, SECTOR_PRESETS, SECTOR_SLOT_INTERVALS, SLOT_INTERVAL_LABELS, getSlotInterval
} from '../shared/sectorUtils.js';
import {
  dayKeyOf, fitsWorkingHours, getClinicSchedule, getTimeSlots, isBreakSlot, isDayWorkingHour, slotRow, workingSpan
} from '../shared/scheduleUtils.js';
import { findConflict, freeStaff, slotRange, splitConflicts } from '../shared/conflictUtils.js';
import { MESSAGE_TYPES, renderMessage } from '../shared/messageUtils.js';
import { clientBalance, listDebtors, sessionDue } from '../frontend/src/lib/balance.js';
import { bookableStaff } from '../frontend/src/lib/rbacUtils.js';
import { changeAssignment, givesTreatment } from '../frontend/src/lib/assignments.js';
import { trialDaysLeft, trialEnded } from '../frontend/src/lib/trial.js';
import { buildCsv } from '../frontend/src/lib/excelExport.js';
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

const biz = (settings, extra = {}) => ({ work_start_time: '09:00', work_end_time: '19:00', working_days: { sector_type: 'berber', active_days: ['Pzt', 'Sal'], break_enabled: false, ...settings }, ...extra });

test('saat aralığı iş türüne göre sınırlanır, varsayılan saat başıdır', () => {
  for (const key of Object.keys(SECTOR_PRESETS)) {
    assert.ok(SECTOR_SLOT_INTERVALS[key]?.includes(60), key);
    SECTOR_SLOT_INTERVALS[key].forEach((m) => assert.ok(SLOT_INTERVAL_LABELS[m]));
    assert.equal(getSlotInterval({ working_days: { sector_type: key } }), 60);
  }
  assert.equal(getSlotInterval(biz({ slot_interval: 30 })), 30);
  assert.equal(getSlotInterval(biz({ slot_interval: 7 })), 60);
  assert.equal(getSlotInterval(biz({ slot_interval: 30, sector_type: 'hali_saha' })), 60, 'halı sahada buçuk yok');
});

test('takvim saatleri mesai ve aralığa göre üretilir', () => {
  const hourly = getTimeSlots(getClinicSchedule(biz({})));
  assert.deepEqual([hourly[0], hourly.at(-1), hourly.length], ['09:00', '18:00', 10]);
  const half = getTimeSlots(getClinicSchedule(biz({ slot_interval: 30 })));
  assert.deepEqual([half[1], half.at(-1), half.length], ['09:30', '18:30', 20]);
  const night = getTimeSlots(getClinicSchedule(biz({ sector_type: 'hali_saha' }, { work_start_time: '16:00', work_end_time: '24:00' })));
  assert.deepEqual([night[0], night.at(-1)], ['16:00', '23:00']);
  assert.deepEqual([slotRow('14:45', 30), slotRow('14:45:00', 60)], ['14:30', '14:00']);
  assert.equal(dayKeyOf('2026-12-29'), 'Sal');
});

test('hizmet kapanışı ve molayı aşamaz', () => {
  const s = getClinicSchedule(biz({ break_enabled: true, break_start: '12:00', break_end: '13:00' }));
  assert.equal(isDayWorkingHour('Pzt', '19:00', s), false, 'kapanış saatinde randevu başlamaz');
  assert.equal(fitsWorkingHours('Pzt', '18:00', 60, s), true);
  assert.equal(fitsWorkingHours('Pzt', '18:00', 90, s), false);
  assert.equal(fitsWorkingHours('Pzt', '11:30', 30, s), true);
  assert.equal(fitsWorkingHours('Pzt', '11:30', 60, s), false);
  assert.equal(fitsWorkingHours('Pzt', '12:30', 30, s), false);
  assert.equal(fitsWorkingHours('Paz', '10:00', 30, s), false);
});

test('iptal edilen randevu borç yazmaz, fazla ödeme başkasının borcunu kapatmaz', () => {
  const s = (id, patient_id, price, status = 'bekliyor') => ({ id, patient_id, status, treatment: { price } });
  const sessions = [s('a', 'p1', 600), s('b', 'p1', 400, 'iptal'), s('c', 'p2', 500)];
  const payments = [{ patient_id: 'p1', session_id: 'a', amount: 900 }];
  assert.deepEqual(clientBalance(sessions.slice(0, 2), []), { totalCost: 600, paid: 0, debt: 600 });
  assert.deepEqual(listDebtors([{ id: 'p1' }, { id: 'p2' }], sessions, payments).map((d) => [d.id, d.debt, d.sessionCount]), [['p2', 500, 1]]);
  assert.equal(sessionDue(sessions[1], []), 0);
  assert.equal(clientBalance([s('d', 'p1', 300, 'gelmedi'), s('e', 'p1', 200)], []).debt, 500, 'gelmedi ve günü gelmemiş randevu borca yazılır');
});

test('Excel çıktısı formül çalıştırmaz, sayıları bozmaz', () => {
  assert.equal(buildCsv(['Ad', 'Tutar'], [['=HYPERLINK("x")', 1200.5]]), '\uFEFF"Ad";"Tutar"\r\n"\'=HYPERLINK(""x"")";1200,5');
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

test('gece yarısı kapanan işletmede son saat dolu saat aralığına sığar', () => {
  for (const clinic of [
    { work_start_time: '10:00', work_end_time: '23:59', working_days: { sector_type: 'hali_saha' } },
    { working_days: { sector_type: 'hali_saha', break_enabled: false, days: { Cum: { active: true, start: '10:00', end: '23:59' } } } }
  ]) {
    const schedule = getClinicSchedule(clinic);
    assert.equal(fitsWorkingHours('Cum', '23:00', 60, schedule), true);
    assert.equal(fitsWorkingHours('Cum', '23:30', 60, schedule), false);
  }
});

test('yeni personel herkese açık hizmeti tekeline almaz', () => {
  const team = [{ id: 'a', role: 'admin' }, { id: 'b', role: 'therapist' }, { id: 's', role: 'secretary' }, { id: 'yeni', role: 'therapist' }];
  const open = { assigned_staff_ids: [] };
  assert.equal(givesTreatment(open, 'yeni', team), true);
  assert.equal(changeAssignment(open, 'yeni', true, team), null);
  assert.deepEqual(changeAssignment(open, 'yeni', false, team), { ids: ['a', 'b'] });
  assert.deepEqual(changeAssignment({ assigned_staff_ids: ['a'] }, 'yeni', true, team), { ids: ['a', 'yeni'] });
  assert.deepEqual(changeAssignment({ assigned_staff_ids: ['a'] }, 'a', false, team), { blocked: true });
  assert.equal(givesTreatment({ assigned_staff_ids: ['ayrilan'] }, 'b', team), true);
});

test('deneme yalnızca bitiş anından sonra biter, aktif hesap etkilenmez', () => {
  const now = Date.parse('2027-01-10T12:00:00Z');
  const c = (status, trial_ends_at) => ({ status, trial_ends_at });
  assert.equal(trialEnded(c('deneme', '2027-01-10T12:00:01Z'), now), false);
  assert.equal(trialEnded(c('deneme', '2027-01-10T11:59:59Z'), now), true);
  assert.equal(trialEnded(c('aktif', '2020-01-01T00:00:00Z'), now), false);
  assert.equal(trialEnded(c('deneme', null), now), false);
  assert.equal(trialDaysLeft(c('deneme', '2027-01-12T00:00:00Z'), now), 2);
});

test('gece yarısını geçen mesai ertesi günün ilk saatlerini açar', () => {
  const days = { Cum: { active: true, start: '16:00', end: '02:00' }, Cmt: { active: true, start: '14:00', end: '23:00' }, Paz: { active: false, start: '10:00', end: '20:00' } };
  const s = getClinicSchedule({ working_days: { sector_type: 'hali_saha', break_enabled: false, days } });
  assert.equal(isDayWorkingHour('Cum', '23:00', s), true);
  assert.equal(isDayWorkingHour('Cmt', '01:00', s), true, 'cuma gecesinin devamı');
  assert.equal(isDayWorkingHour('Cmt', '02:00', s), false);
  assert.equal(isDayWorkingHour('Cum', '01:00', s), false, 'perşembe kapalı');
  assert.equal(isDayWorkingHour('Paz', '00:00', s), false, 'cumartesi 23:00 kapanır');
  assert.equal(fitsWorkingHours('Cum', '23:30', 60, s), true, 'gece yarısını aşan maç');
  assert.equal(fitsWorkingHours('Cmt', '01:00', 60, s), true);
  assert.equal(fitsWorkingHours('Cmt', '01:30', 60, s), false);
  assert.equal(fitsWorkingHours('Cmt', '22:30', 60, s), false);
  const slots = getTimeSlots(s);
  assert.deepEqual([slots[0], slots[1], slots[2], slots.at(-1)], ['00:00', '01:00', '14:00', '23:00']);
  assert.deepEqual(workingSpan(days), { start: '14:00', end: '02:00' });
  assert.deepEqual(workingSpan({ Pzt: { active: true, start: '09:00', end: '24:00' } }), { start: '09:00', end: '24:00' });
  // Pazar gecesi pazartesiye taşar
  const sunday = getClinicSchedule({ working_days: { sector_type: 'hali_saha', break_enabled: false, days: { Paz: { active: true, start: '16:00', end: '01:00' } } } });
  assert.equal(isDayWorkingHour('Pzt', '00:00', sunday), true);
});

test('borç randevunun kendi fiyatıyla hesaplanır, zam eskiye işlemez', () => {
  const row = (price, treatment) => ({ id: 'a', patient_id: 'p1', status: 'tamamlandi', price, treatment });
  assert.equal(clientBalance([row(400, { price: 600 })], []).debt, 400);
  assert.equal(clientBalance([row(0, { price: 600 })], []).debt, 0);
  assert.equal(clientBalance([row(undefined, { price: 600 })], []).debt, 600, 'fiyatı yazılmamış eski kayıt');
  assert.equal(clientBalance([row(400, null)], []).debt, 400, 'hizmet silinmiş');
});

test('kendi takvimi olan personel yalnızca kendine randevu yazar', () => {
  const team = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(bookableStaff(team, { role: 'therapist', staff_id: 'b' }), [{ id: 'b' }]);
  assert.equal(bookableStaff(team, { role: 'secretary', staff_id: 'b' }).length, 2);
  assert.equal(bookableStaff(team, null).length, 2);
});
