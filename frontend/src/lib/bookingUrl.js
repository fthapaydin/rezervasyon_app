// Müşterilerin randevu aldığı site. Paylaşılan bütün bağlantılar buradan üretilir.
export const BOOKING_BASE = (import.meta.env.VITE_BOOKING_URL || 'https://randevu.fizyotim.com').replace(/\/$/, '');

export const bookingUrlFor = (clinic) => (
  clinic?.slug ? `${BOOKING_BASE}/?clinic=${encodeURIComponent(clinic.slug)}` : BOOKING_BASE
);
