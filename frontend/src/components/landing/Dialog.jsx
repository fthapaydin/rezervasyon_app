import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

/** Tanıtım sayfasındaki giriş ve kayıt pencereleri için ortak kabuk. */
export default function Dialog({ title, description, onClose, locked = false, wide = false, children }) {
  const panelRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    panelRef.current?.querySelector('input')?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !locked) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [locked, onClose]);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-gray-900/40" onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) onClose(); }}>
      <div className="min-h-full flex items-start sm:items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="landing-dialog-title"
          className={`pointer-events-auto relative w-full ${wide ? 'max-w-lg' : 'max-w-sm'} bg-white rounded-2xl shadow-2xl p-6 sm:p-7`}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={locked}
            aria-label="Kapat"
            className="absolute right-4 top-4 h-8 w-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer disabled:opacity-40"
          >
            <X size={18} />
          </button>
          <h2 id="landing-dialog-title" className="text-xl font-semibold text-gray-900 pr-8">{title}</h2>
          {description && <p className="mt-1 text-sm text-gray-500">{description}</p>}
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </div>
  );
}
