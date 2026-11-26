import { useState } from 'react';
import axios from 'axios';
import { supabase } from '../lib/supabase';
import { API_URL } from '../lib/api';
import { 
  Users, Plus, X, Pencil, Trash2, ShieldCheck, Stethoscope, UserCheck, Phone, Mail, 
  CheckCircle2, KeyRound, Layers, Check, Copy, Shield, Lock, Activity, Eye, EyeOff
} from 'lucide-react';
import { useToast } from '../components/ui/Toast';
import ConfirmModal from '../components/ui/ConfirmModal';
import { 
  ALL_TABS, getDefaultTabsForRole, getStaffPassword, getStaffAllowedTabs, syncStaffMetaToClinic,
  getTreatmentAssignedStaff, syncTreatmentStaffToClinic, getStaffAssignedTreatments
} from '../lib/rbacUtils';
import { getClinicSectorConfig } from '../lib/sectorUtils';

const COLOR_PRESETS = [
  '#059669', // Emerald
  '#2563eb', // Blue
  '#7c3aed', // Purple
  '#ea580c', // Orange
  '#db2777', // Pink
  '#0d9488', // Teal
  '#4b5563', // Gray
];

export default function Staff({ clinic, staff = [], treatments = [], refresh }) {
  const { toast } = useToast();
  const sector = getClinicSectorConfig(clinic);

  const ROLE_MAP = {
    admin:     { label: `${sector.businessSingular} Sahibi / Yönetici`, icon: ShieldCheck, bg: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
    therapist: { label: sector.staffSingular,                         icon: Stethoscope,  bg: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    secretary: { label: 'Sekreterlik / Danışma',                      icon: UserCheck,    bg: 'bg-amber-50 text-amber-700 border-amber-200' },
  };

  const [showModal, setShowModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [staffToDelete, setStaffToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [modalMode, setModalMode] = useState('add'); // 'add' | 'edit'
  const [selectedStaff, setSelectedStaff] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedPassId, setCopiedPassId] = useState(null);
  const [showModalPassword, setShowModalPassword] = useState(false);
  const [visiblePassIds, setVisiblePassIds] = useState({});

  const [formData, setFormData] = useState({
    full_name: '',
    role: 'therapist',
    title: sector.staffTitle || 'Uzman',
    color: '#059669',
    phone: '',
    email: '',
    password: '123456',
    allowed_tabs: getDefaultTabsForRole('therapist'),
    assigned_treatment_ids: [],
  });

  const openAdd = () => {
    setModalMode('add');
    setSelectedStaff(null);
    setFormData({
      full_name: '',
      role: 'therapist',
      title: sector.staffTitle || 'Uzman',
      color: COLOR_PRESETS[Math.floor(Math.random() * COLOR_PRESETS.length)],
      phone: '',
      email: '',
      password: '123456',
      allowed_tabs: getDefaultTabsForRole('therapist'),
      assigned_treatment_ids: treatments.map(t => t.id),
    });
    setShowModal(true);
  };

  const openEdit = (member) => {
    setModalMode('edit');
    setSelectedStaff(member);
    const pass = getStaffPassword(member, clinic);
    const tabs = getStaffAllowedTabs(member, clinic);
    const assignedTreats = getStaffAssignedTreatments(member.id, treatments, clinic).map(t => t.id);
    setFormData({
      full_name: member.full_name || '',
      role: member.role || 'therapist',
      title: member.title || '',
      color: member.color || '#059669',
      phone: member.phone || '',
      email: member.email || '',
      password: pass,
      allowed_tabs: tabs,
      assigned_treatment_ids: assignedTreats,
    });
    setShowModal(true);
  };

  const toggleTreatment = (treatmentId) => {
    setFormData(prev => {
      const current = prev.assigned_treatment_ids || [];
      const next = current.includes(treatmentId)
        ? current.filter(id => id !== treatmentId)
        : [...current, treatmentId];
      return { ...prev, assigned_treatment_ids: next };
    });
  };

  const handleRoleChange = (newRole) => {
    setFormData(prev => ({
      ...prev,
      role: newRole,
      title: newRole === 'admin' 
        ? `${sector.businessSingular} Yöneticisi` 
        : newRole === 'secretary' 
        ? 'Sekreter / Danışma' 
        : sector.staffTitle,
      allowed_tabs: getDefaultTabsForRole(newRole),
    }));
  };

  const toggleTab = (tabId) => {
    setFormData(prev => {
      const current = prev.allowed_tabs || [];
      const next = current.includes(tabId)
        ? current.filter(id => id !== tabId)
        : [...current, tabId];
      return { ...prev, allowed_tabs: next };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.full_name.trim()) return;
    if (clinic?.is_demo_sandbox) {
      toast.info('Canlı Demo modundasınız. Kendi ekibinizi eklemek için 30 saniyede ücretsiz hesabınızı açabilirsiniz.', 'Demo Önizleme');
      setShowModal(false);
      return;
    }

    setSubmitting(true);
    try {
      let targetStaffId = selectedStaff?.id;
      const { assigned_treatment_ids, ...cleanFormData } = formData;

      if (modalMode === 'add') {
        const payload = {
          ...cleanFormData,
          clinic_id: clinic?.id,
          is_active: true,
        };

        let { data, error } = await supabase.from('staff').insert([payload]).select();

        // Eğer veritabanında password veya allowed_tabs kolonları henüz eklenmemişse
        if (error && (error.message?.includes('password') || error.message?.includes('allowed_tabs'))) {
          delete payload.password;
          delete payload.allowed_tabs;
          const retry = await supabase.from('staff').insert([payload]).select();
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          // Backend API fallback
          try {
            const apiRes = await axios.post(`${API_URL}/staff`, { ...payload, clinic_id: clinic?.id });
            targetStaffId = apiRes.data?.id;
          } catch (apiErr) {
            throw new Error(apiErr.response?.data?.error || error.message);
          }
        } else if (data?.[0]) {
          targetStaffId = data[0].id;
        }

        // Yedek JSONB senkronizasyonu
        if (targetStaffId) {
          await syncStaffMetaToClinic(clinic, targetStaffId, {
            password: formData.password,
            allowed_tabs: formData.allowed_tabs
          });
        }

        toast.success(`"${formData.full_name}" ekibe eklendi.`, `${sector.staffSingular} Kaydedildi`);
      } else {
        const payload = { ...cleanFormData };
        let { error } = await supabase
          .from('staff')
          .update(payload)
          .eq('id', selectedStaff.id);

        if (error && (error.message?.includes('password') || error.message?.includes('allowed_tabs'))) {
          delete payload.password;
          delete payload.allowed_tabs;
          const retry = await supabase
            .from('staff')
            .update(payload)
            .eq('id', selectedStaff.id);
          error = retry.error;
        }

        if (error) {
          try {
            await axios.put(`${API_URL}/staff/${selectedStaff.id}`, payload);
          } catch (apiErr) {
            throw new Error(apiErr.response?.data?.error || error.message);
          }
        }

        // Yedek JSONB senkronizasyonu
        await syncStaffMetaToClinic(clinic, selectedStaff.id, {
          password: formData.password,
          allowed_tabs: formData.allowed_tabs
        });

        toast.success(`"${formData.full_name}" bilgileri güncellendi.`, `${sector.staffSingular} Güncellendi`);
      }

      // Hizmet / Tedavi Atamalarını Senkronize Et
      if (targetStaffId && (formData.role === 'therapist' || formData.role === 'admin')) {
        const selectedTreatIds = formData.assigned_treatment_ids || [];
        for (const tr of treatments) {
          const currentStaff = getTreatmentAssignedStaff(tr, clinic);
          const shouldHave = selectedTreatIds.includes(tr.id);
          const doesHave = currentStaff.includes(targetStaffId);

          if (shouldHave && !doesHave) {
            const updatedStaff = [...currentStaff, targetStaffId];
            await supabase.from('treatments').update({ assigned_staff_ids: updatedStaff }).eq('id', tr.id);
            await syncTreatmentStaffToClinic(clinic, tr.id, updatedStaff);
          } else if (!shouldHave && doesHave) {
            const updatedStaff = currentStaff.filter(id => id !== targetStaffId);
            await supabase.from('treatments').update({ assigned_staff_ids: updatedStaff }).eq('id', tr.id);
            await syncTreatmentStaffToClinic(clinic, tr.id, updatedStaff);
          }
        }
      }

      setShowModal(false);
      refresh();
    } catch (err) {
      toast.error(err.message || 'Personel kaydedilirken hata oluştu.', 'Hata');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!staffToDelete) return;
    if (clinic?.is_demo_sandbox) {
      toast.info('Canlı Demo modunda örnek personel silinemez.', 'Demo Önizleme');
      setShowDeleteModal(false);
      return;
    }
    setDeleting(true);
    try {
      const { error } = await supabase.from('staff').delete().eq('id', staffToDelete.id);
      if (error) {
        await axios.delete(`${API_URL}/staff/${staffToDelete.id}`);
      }

      // Tedavi atamalarından da temizle
      for (const tr of treatments) {
        const currentStaff = getTreatmentAssignedStaff(tr, clinic);
        if (currentStaff.includes(staffToDelete.id)) {
          const updatedStaff = currentStaff.filter(id => id !== staffToDelete.id);
          await supabase.from('treatments').update({ assigned_staff_ids: updatedStaff }).eq('id', tr.id);
          await syncTreatmentStaffToClinic(clinic, tr.id, updatedStaff);
        }
      }

      toast.success(`"${staffToDelete.full_name}" başarıyla silindi.`, 'Personel Silindi');
      setShowDeleteModal(false);
      setStaffToDelete(null);
      refresh();
    } catch (err) {
      toast.error(err.message || 'Silme işlemi sırasında hata oluştu.', 'Hata');
    } finally {
      setDeleting(false);
    }
  };

  const copyPassword = (staffId, pass) => {
    navigator.clipboard.writeText(pass);
    setCopiedPassId(staffId);
    toast.info('Personel başlangıç şifresi panoya kopyalandı.', 'Şifre Kopyalandı');
    setTimeout(() => setCopiedPassId(null), 2000);
  };

  return (
    <div className="space-y-6">
      <ConfirmModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        onConfirm={confirmDelete}
        title="Personeli Sil"
        message={`"${staffToDelete?.full_name}" isimli personeli silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`}
        confirmText="Sil"
        loading={deleting}
      />

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <p className="text-[13px] text-gray-500">
            {sector.staffPlural}inizi ve ekip üyelerinizi ekleyin; kendi e-postalarıyla giriş yapıp sadece yetkili oldukları sekmeleri yönetebilirler.
          </p>
        </div>
        <button
          onClick={openAdd}
          className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-semibold flex items-center gap-2 shadow-sm transition-all cursor-pointer"
        >
          <Plus size={16} />
          <span>Yeni {sector.staffSingular} Ekle</span>
        </button>
      </div>

      {/* Staff Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {staff.length === 0 ? (
          <div className="col-span-full bg-white rounded-2xl border border-dashed border-gray-300 p-12 text-center text-gray-400">
            Henüz personel eklenmemiş. Yukarıdaki butondan {sector.staffSingular.toLowerCase()} veya sekreter ekleyebilirsiniz.
          </div>
        ) : (
          staff.map((member) => {
            const roleInfo = ROLE_MAP[member.role] || ROLE_MAP.therapist;
            const RoleIcon = roleInfo.icon;
            const staffPass = getStaffPassword(member, clinic);
            const staffTabs = getStaffAllowedTabs(member, clinic);
            const memberTreatments = getStaffAssignedTreatments(member.id, treatments, clinic);

            return (
              <div
                key={member.id}
                className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs hover:shadow-sm transition-all flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-11 h-11 rounded-2xl flex items-center justify-center text-white font-bold text-[15px] shadow-sm shrink-0"
                        style={{ backgroundColor: member.color || '#059669' }}
                      >
                        {member.full_name?.charAt(0)}
                      </div>
                      <div>
                        <h4 className="font-bold text-gray-900 text-[15px]">{member.full_name}</h4>
                        <p className="text-[12px] text-gray-400 font-medium">{member.title || sector.staffTitle}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEdit(member)}
                        className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700 transition-colors cursor-pointer"
                        title="Düzenle"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        onClick={() => {
                          setStaffToDelete(member);
                          setShowDeleteModal(true);
                        }}
                        className="p-1.5 rounded-lg hover:bg-rose-50 text-gray-400 hover:text-rose-600 transition-colors cursor-pointer"
                        title="Sil"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Role Badge & Color */}
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${roleInfo.bg}`}>
                      <RoleIcon size={12} />
                      <span>{roleInfo.label}</span>
                    </span>

                    <span
                      className="w-3.5 h-3.5 rounded-full border border-white shadow-2xs"
                      style={{ backgroundColor: member.color || '#059669' }}
                      title="Takvim Rengi"
                    />
                  </div>

                  {/* Allowed Tabs Summary */}
                  <div className="mb-2.5 py-2 px-3 rounded-xl bg-gray-50/80 border border-gray-100 flex items-center justify-between text-[11px]">
                    <span className="text-gray-500 font-medium flex items-center gap-1.5">
                      <Layers size={13} className="text-slate-500" />
                      <span>Erişim İzinleri:</span>
                    </span>
                    <span className="font-bold text-slate-700">
                      {member.role === 'admin' ? 'Tam Yetki (9/9)' : `${staffTabs.length} Sekme`}
                    </span>
                  </div>

                  {/* Uyguladığı Hizmetler / Tedaviler */}
                  {(member.role === 'therapist' || member.role === 'admin') && (
                    <div className="mb-3 py-2 px-3 rounded-xl bg-gray-50/80 border border-gray-100 flex flex-col gap-1 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="text-gray-500 font-medium flex items-center gap-1.5">
                          <Activity size={13} className="text-emerald-600" />
                          <span>Atanan {sector.servicePlural}:</span>
                        </span>
                        <span className="font-bold text-slate-700">
                          {memberTreatments.length > 0 ? (
                            `${memberTreatments.length} ${sector.serviceSingular}`
                          ) : (
                            <span className="text-amber-600 font-normal">Atama Yok</span>
                          )}
                        </span>
                      </div>
                      {memberTreatments.length > 0 ? (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {memberTreatments.slice(0, 3).map((t) => (
                            <span
                              key={t.id}
                              className="px-1.5 py-0.5 bg-white border border-gray-200 text-gray-700 rounded-md text-[10px] font-medium truncate max-w-[120px]"
                              title={t.name}
                            >
                              {t.name}
                            </span>
                          ))}
                          {memberTreatments.length > 3 && (
                            <span className="px-1.5 py-0.5 bg-gray-200 text-gray-600 rounded-md text-[10px] font-bold">
                              +{memberTreatments.length - 3}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[10px] text-gray-400 mt-0.5">
                          Düzenle ile {sector.serviceSingular.toLowerCase()} atayabilirsiniz
                        </span>
                      )}
                    </div>
                  )}

                  {/* Contact Info & Password */}
                  <div className="space-y-2 pt-3 border-t border-gray-100 text-[12px] text-gray-500">
                    {member.email && (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 truncate">
                          <Mail size={13} className="text-gray-400 shrink-0" />
                          <span className="truncate">{member.email}</span>
                        </div>
                      </div>
                    )}
                    {member.phone && (
                      <div className="flex items-center gap-1.5">
                        <Phone size={13} className="text-gray-400 shrink-0" />
                        <span>{member.phone}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1 font-mono">
                        <KeyRound size={12} className="text-slate-400" /> Şifre: <strong className="text-slate-700">{visiblePassIds[member.id] ? staffPass : '••••••'}</strong>
                        <button
                          type="button"
                          onClick={() => setVisiblePassIds(prev => ({ ...prev, [member.id]: !prev[member.id] }))}
                          className="text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer ml-0.5"
                          title={visiblePassIds[member.id] ? "Şifreyi Gizle" : "Şifreyi Göster"}
                        >
                          {visiblePassIds[member.id] ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </span>
                      <button
                        type="button"
                        onClick={() => copyPassword(member.id, staffPass)}
                        className="text-[10px] font-semibold text-emerald-600 hover:text-emerald-700 flex items-center gap-1 cursor-pointer"
                        title="Giriş şifresini kopyala"
                      >
                        {copiedPassId === member.id ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                        <span>{copiedPassId === member.id ? 'Kopyalandı' : 'Kopyala'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowModal(false)} />
          <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100 mb-5 sticky top-0 bg-white z-10">
              <div className="flex items-center gap-2">
                <Users size={18} className="text-emerald-600" />
                <h3 className="text-[16px] font-bold text-gray-900">
                  {modalMode === 'add' ? `Yeni ${sector.staffSingular} Tanımla` : `${sector.staffSingular} Bilgilerini ve Yetkilerini Düzenle`}
                </h3>
              </div>
              <button
                onClick={() => setShowModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-[12px] font-semibold text-gray-600 mb-1">Ad Soyad *</label>
                <input
                  required
                  type="text"
                  placeholder={`Örn: ${sector.staffTitle} Ayşe Yılmaz`}
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                  className="input-field"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[12px] font-semibold text-gray-600 mb-1">Rol (Görev) *</label>
                  <select
                    value={formData.role}
                    onChange={(e) => handleRoleChange(e.target.value)}
                    className="input-field bg-white"
                  >
                    <option value="therapist">{sector.staffSingular} (Kendi takvimi &amp; {sector.clientPlural.toLowerCase()})</option>
                    <option value="secretary">Sekreterlik / Danışma (Randevu yönetimi)</option>
                    <option value="admin">{sector.businessSingular} Yöneticisi (Tüm yetkiler)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-gray-600 mb-1">Unvan / Uzmanlık</label>
                  <input
                    type="text"
                    placeholder={`Örn: ${sector.staffTitle}`}
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    className="input-field"
                  />
                </div>
              </div>

              {/* Login Credentials: Email & Password */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
                <div className="flex items-center gap-2 text-slate-800 font-bold text-[13px]">
                  <KeyRound size={15} className="text-emerald-600" />
                  <span>Sisteme Giriş Bilgileri</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Personeliniz {sector.businessSingular.toLowerCase()} sistemine giriş yaparken bu e-posta ve şifreyi kullanacaktır. Dilediğinde kendi ekranından şifresini değiştirebilir.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-gray-600 mb-1">Giriş E-Postası *</label>
                    <input
                      required
                      type="email"
                      placeholder="ayse@isletme.com"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      className="input-field bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-gray-600 mb-1">Başlangıç Şifresi *</label>
                    <div className="relative">
                      <input
                        required
                        type={showModalPassword ? "text" : "password"}
                        placeholder="123456"
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        className="input-field bg-white font-mono pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setShowModalPassword(!showModalPassword)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                        title={showModalPassword ? "Şifreyi Gizle" : "Şifreyi Göster"}
                      >
                        {showModalPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-gray-600 mb-1">İletişim Telefonu</label>
                  <input
                    type="tel"
                    placeholder="05XXXXXXXXX"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="input-field bg-white"
                  />
                </div>
              </div>

              {/* Calendar Color Picker */}
              <div>
                <label className="block text-[12px] font-semibold text-gray-600 mb-2">Takvimde {sector.staffSingular} Rengi</label>
                <div className="flex items-center gap-3">
                  {COLOR_PRESETS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setFormData({ ...formData, color })}
                      className={`w-7 h-7 rounded-full transition-all cursor-pointer flex items-center justify-center ${
                        formData.color === color ? 'ring-2 ring-offset-2 ring-emerald-600 scale-110' : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: color }}
                    >
                      {formData.color === color && <CheckCircle2 size={14} className="text-white" />}
                    </button>
                  ))}
                </div>
              </div>

              {/* Uyguladığı Hizmetler (Uzman veya Yönetici ise) */}
              {(formData.role === 'therapist' || formData.role === 'admin') && (
                <div className="pt-3 border-t border-gray-100 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <label className="text-[12px] font-bold text-gray-800 flex items-center gap-1.5">
                        <Activity size={14} className="text-emerald-600" />
                        <span>Uyguladığı {sector.servicePlural}</span>
                      </label>
                      <p className="text-[11px] text-gray-400">
                        Bu {sector.staffSingular.toLowerCase()}in verebileceği {sector.servicePlural.toLowerCase()}i seçin. Randevu alınırken sadece atandığı hizmetlerde listelenir.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, assigned_treatment_ids: treatments.map(t => t.id) })}
                        className="text-[11px] font-semibold text-emerald-600 hover:text-emerald-700 hover:underline cursor-pointer"
                      >
                        Tümü ({treatments.length})
                      </button>
                      <span className="text-gray-300">•</span>
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, assigned_treatment_ids: [] })}
                        className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 hover:underline cursor-pointer"
                      >
                        Temizle
                      </button>
                    </div>
                  </div>

                  {treatments.length === 0 ? (
                    <div className="p-3 text-center text-xs text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                      Henüz {sector.serviceSingular.toLowerCase()} tanımlanmamış. {sector.servicePlural} sekmesinden ekleyebilirsiniz.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {treatments.map((tr) => {
                        const isChecked = formData.assigned_treatment_ids?.includes(tr.id);
                        return (
                          <label
                            key={tr.id}
                            className={`flex items-center justify-between p-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                              isChecked
                                ? 'border-emerald-300 bg-emerald-50/50 text-emerald-950 font-medium shadow-2xs'
                                : 'border-gray-200 hover:border-gray-300 bg-gray-50/30 text-gray-600'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <input
                                type="checkbox"
                                className="rounded text-emerald-600 focus:ring-emerald-500"
                                checked={isChecked}
                                onChange={() => toggleTreatment(tr.id)}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-[12px] font-bold leading-tight truncate">{tr.name}</div>
                                <div className="text-[10px] text-gray-400 mt-0.5">{tr.duration_minutes || 60} dk</div>
                              </div>
                            </div>
                            <span className="text-[11px] font-semibold text-slate-700 ml-2 shrink-0">
                              {tr.price ? `${tr.price} ₺` : 'Ücretsiz'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* RBAC Allowed Tabs Selection */}
              <div className="pt-3 border-t border-gray-100 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-[12px] font-bold text-gray-800 flex items-center gap-1.5">
                      <Shield size={14} className="text-emerald-600" />
                      <span>Erişebileceği Sekmeler &amp; Sayfalar</span>
                    </label>
                    <p className="text-[11px] text-gray-400">
                      Personelin sol menüde görebileceği sekmeleri belirleyin.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, allowed_tabs: ALL_TABS.map(t => t.id) })}
                      className="text-[11px] font-semibold text-emerald-600 hover:text-emerald-700 hover:underline cursor-pointer"
                    >
                      Tümü
                    </button>
                    <span className="text-gray-300">•</span>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, allowed_tabs: getDefaultTabsForRole(formData.role) })}
                      className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 hover:underline cursor-pointer"
                    >
                      Varsayılan
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ALL_TABS.map((tab) => {
                    const isChecked = formData.allowed_tabs?.includes(tab.id);
                    return (
                      <label
                        key={tab.id}
                        className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                          isChecked
                            ? 'border-emerald-300 bg-emerald-50/50 text-emerald-950 font-medium'
                            : 'border-gray-200 hover:border-gray-300 bg-gray-50/30 text-gray-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                          checked={isChecked}
                          onChange={() => toggleTab(tab.id)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12px] font-bold leading-tight">{tab.label}</div>
                          <div className="text-[10px] text-gray-400 truncate mt-0.5">{tab.desc}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="h-10 px-4 rounded-xl text-[13px] font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-10 px-5 rounded-xl text-[13px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Kaydediliyor...' : modalMode === 'add' ? `${sector.staffSingular} Ekle` : 'Güncelle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
