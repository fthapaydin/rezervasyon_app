import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export function Field({ label, hint, as: Tag = 'input', className = '', children, ...props }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-[13px] font-medium text-gray-700 mb-1.5">{label}</label>
      <Tag id={id} className={`input-field ${Tag === 'textarea' ? '!h-auto py-2.5' : ''}`} {...props}>{children}</Tag>
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

export function PasswordField({ label, ...props }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-medium text-gray-700 mb-1.5">{label}</label>
      <div className="relative">
        <input id={id} type={visible ? 'text' : 'password'} className="input-field !pr-11" {...props} />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Şifreyi gizle' : 'Şifreyi göster'}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center rounded-md text-gray-400 hover:text-gray-700 cursor-pointer"
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  );
}

export function FormError({ children }) {
  if (!children) return null;
  return <p role="alert" className="rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-[13px] text-red-700">{children}</p>;
}

export const onlyPhone = (value) => value.replace(/\D/g, '').slice(0, 11);
