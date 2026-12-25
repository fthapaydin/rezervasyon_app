// Deneme süresi: veritabanındaki _trial_ended() ve backend/lib/auth.js trialEnded ile aynı kural.
export function trialEnded(clinic, now = Date.now()) {
  return !clinic?.is_demo_sandbox && clinic?.status === 'deneme' && Boolean(clinic.trial_ends_at)
    && new Date(clinic.trial_ends_at).getTime() < now;
}

export function trialDaysLeft(clinic, now = Date.now()) {
  if (!clinic?.trial_ends_at) return null;
  return Math.max(0, Math.ceil((new Date(clinic.trial_ends_at).getTime() - now) / 86400000));
}
