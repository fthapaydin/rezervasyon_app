import { renderMessage } from './messageUtils';
import { buildDirectWhatsAppUrl, getClinicSectorConfig, getClinicSettings } from './sectorUtils';

/** Hatırlatma mesajını WhatsApp'ta açar. Telefon yoksa false döner. */
export function sendWhatsAppReminder(session, clinic) {
  const phone = session?.patient?.phone;
  if (!phone) return false;

  const text = renderMessage('reminder', {
    ad: session.patient.full_name,
    tarih: session.session_date,
    saat: session.session_time,
    hizmet: session.treatment?.name,
    personel: session.therapist?.full_name,
    isletme: clinic?.name || getClinicSectorConfig(clinic).businessSingular
  }, getClinicSettings(clinic).message_templates);

  window.open(buildDirectWhatsAppUrl(phone, text), '_blank');
  return true;
}
