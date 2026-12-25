// Borç ve tahsilat hesabının tek yeri: Özet, Ödemeler, müşteri kartı, raporlar ve PDF'ler bunu kullanır.

/** İptal edilen randevu ücretlendirilmez. */
export const isBillable = (session) => session.status !== 'iptal';

/** Randevunun alındığı günkü fiyatı; fiyatı yazılmamış kayıtta hizmetin bugünkü fiyatı */
export const sessionPrice = (session) => Number(session.price ?? session.treatment?.price ?? 0);

/** Randevudan doğan tutar (iptalse 0) */
export const sessionCharge = (session) => (isBillable(session) ? sessionPrice(session) : 0);

export const sumPayments = (payments = []) => payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

/** Tek randevunun ödenmemiş kısmı */
export const sessionDue = (session, payments = []) => (
  Math.max(0, sessionCharge(session) - sumPayments(payments.filter((p) => p.session_id === session.id)))
);

/** Tek müşterinin durumu; sessions ve payments o müşteriye ait olmalı. */
export function clientBalance(sessions = [], payments = []) {
  const totalCost = sessions.reduce((sum, s) => sum + sessionCharge(s), 0);
  const paid = sumPayments(payments);
  return { totalCost, paid, debt: Math.max(0, totalCost - paid) };
}

/** Borcu olan müşteriler. Birinin fazla ödemesi başkasının borcunu kapatmaz. */
export function listDebtors(patients = [], sessions = [], payments = []) {
  const group = (rows) => rows.reduce((map, r) => {
    (map[r.patient_id] ||= []).push(r);
    return map;
  }, {});
  const sessionsOf = group(sessions);
  const paymentsOf = group(payments);
  return patients
    .map((p) => ({ ...p, ...clientBalance(sessionsOf[p.id], paymentsOf[p.id]), sessionCount: (sessionsOf[p.id] || []).filter(isBillable).length }))
    .filter((p) => p.debt > 0);
}
