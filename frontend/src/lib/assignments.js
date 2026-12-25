// Hizmet-kişi atamaları. treatments.assigned_staff_ids boşsa hizmeti herkes verebilir.
const isProvider = (s) => s.role === 'therapist' || s.role === 'admin';

/** Ekipten ayrılmış kişilerin kimlikleri sayılmaz; geriye kimse kalmıyorsa hizmet herkese açıktır. */
const currentIds = (treatment, staff) => (treatment.assigned_staff_ids || []).filter((id) => staff.some((s) => s.id === id));

export function givesTreatment(treatment, staffId, staff) {
  const ids = currentIds(treatment, staff);
  return ids.length === 0 || ids.includes(staffId);
}

/**
 * Kişinin seçimine göre yazılacak yeni liste; değişmiyorsa null.
 * Hizmeti veren son kişi çıkarılamaz (boş liste "herkes" demek olurdu): { blocked: true }.
 */
export function changeAssignment(treatment, staffId, gives, staff) {
  if (givesTreatment(treatment, staffId, staff) === gives) return null;
  const ids = currentIds(treatment, staff);
  if (gives) return { ids: [...ids, staffId] };
  const rest = (ids.length ? ids : staff.filter(isProvider).map((s) => s.id)).filter((id) => id !== staffId);
  return rest.length ? { ids: rest } : { blocked: true };
}
