/**
 * Tanıtım sayfasındaki formu kaydeder. Kayıt olmazsa hata fırlatır: çağıran taraf bunu kullanıcıya göstermeli.
 * Anonim ziyaretçi yalnızca ekleyebildiği için (RLS) id/admin_notes gönderilmez, satır geri okunmaz.
 */
export async function saveNewDemoRequest(supabase, reqData) {
  const { error } = await supabase.from('demo_requests').insert([{
    full_name: reqData.full_name,
    clinic_name: reqData.clinic_name,
    phone: reqData.phone,
    email: reqData.email || '',
    city: reqData.city || '',
    plan: reqData.plan || '14-gun-deneme',
    notes: reqData.notes || '',
    status: 'bekliyor'
  }]);
  if (error) throw error;
}
