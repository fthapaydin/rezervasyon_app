import { useRef, useState } from 'react';
import { Printer, Download, Copy, Check, X } from 'lucide-react';
import { bookingUrlFor } from '../lib/bookingUrl';

export default function QRCodeModal({ clinic, onClose }) {
  const [copied, setCopied] = useState(false);
  const printRef = useRef(null);

  const bookingUrl = bookingUrlFor(clinic);

  const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(bookingUrl)}&margin=10`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(bookingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadImage = async () => {
    try {
      const response = await fetch(qrImageUrl);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${clinic?.slug || 'klinik'}-randevu-karekodu.png`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      window.open(qrImageUrl, '_blank');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-black/50 backdrop-blur-xs transition-opacity animate-in fade-in"
        onClick={onClose}
      />

      {/* Modal Card */}
      <div className="relative bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 md:p-8 z-10 animate-in zoom-in-95 duration-200 border border-gray-100 max-h-[92vh] overflow-y-auto">
        
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute right-5 top-5 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X size={16} />
        </button>

        <h3 className="text-base font-semibold text-gray-900 pr-10">Karekod</h3>
        <p className="mt-0.5 mb-5 text-[13px] text-gray-500">Masaya ya da vitrine koymak için yazdırın.</p>

        {/* Yazdırılan alan */}
        <div ref={printRef} className="rounded-2xl border border-gray-200 bg-white p-8 text-center">
          {clinic?.logo_url && <img src={clinic.logo_url} alt="" className="h-12 mx-auto mb-3 object-contain" />}
          <p className="text-lg font-semibold text-gray-900">{clinic?.name}</p>
          <img src={qrImageUrl} alt="Randevu karekodu" className="w-48 h-48 mx-auto my-5" />
          <p className="text-sm text-gray-700">Randevu almak için kameranızı karekoda tutun.</p>
          {clinic?.phone && <p className="mt-1 text-[13px] text-gray-500">{clinic.phone}</p>}
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-5">
          <button
            onClick={handlePrint}
            className="h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer"
           
          >
            <Printer size={14} />
            <span>Yazdır</span>
          </button>

          <button
            onClick={handleDownloadImage}
            className="h-10 px-3 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs"
            title="Sadece QR Kod Görselini İndir"
          >
            <Download size={14} />
            <span>İndir</span>
          </button>

          <button
            onClick={handleCopyLink}
            className="h-10 px-3 rounded-xl border border-emerald-200 bg-emerald-50/80 hover:bg-emerald-100 text-emerald-800 text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
            <span>{copied ? 'Kopyalandı' : 'Bağlantıyı kopyala'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
