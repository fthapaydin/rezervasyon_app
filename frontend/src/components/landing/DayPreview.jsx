import { useMemo } from 'react';
import { buildSectorDemoDataset } from '../../lib/demoSandboxData';
import { isModuleEnabled } from '../../lib/sectorUtils';

const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Seçilen iş türüne göre örnek bir günün defteri. Veriler demo paneliyle aynı kaynaktan gelir. */
export default function DayPreview({ sector }) {
  const { rows, request, clinic } = useMemo(() => {
    const data = buildSectorDemoDataset(sector.id);
    const seen = new Set();
    const list = data.sessions
      .filter((s) => {
        const time = s.session_time.slice(0, 5);
        if (seen.has(time)) return false;
        seen.add(time);
        return true;
      })
      .slice(0, 4)
      .map((s) => ({ time: s.session_time.slice(0, 5), who: s.patient.full_name, what: s.treatment.name, where: s.therapist.full_name }));
    const wd = data.clinic.working_days;
    if (wd.break_enabled) list.push({ time: wd.break_start, pause: true, until: wd.break_end });
    list.sort((a, b) => minutes(a.time) - minutes(b.time));
    return { rows: list, request: data.requests[0], clinic: data.clinic };
  }, [sector.id]);

  const today = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' }).format(new Date());

  return (
    <figure className="rounded-2xl border border-gray-200 bg-white shadow-lg overflow-hidden">
      <div className="px-5 py-4 flex items-baseline justify-between gap-3 border-b border-gray-100">
        <span className="font-semibold text-gray-900">{today}</span>
        <span className="text-[13px] text-gray-500">{sector.sessionPlural || 'Seanslar'}</span>
      </div>
      <ul className="divide-y divide-gray-100">
        {rows.map((r) => r.pause ? (
          <li key="mola" className="px-5 py-2.5 flex gap-4 text-[13px] text-gray-500 bg-gray-50">
            <span className="w-11 shrink-0 tabular-nums">{r.time}</span>
            <span>Mola, {r.until}’a kadar randevu alınmaz</span>
          </li>
        ) : (
          <li key={r.time} className="px-5 py-3 flex gap-4">
            <span className="w-11 shrink-0 text-sm font-medium text-gray-900 tabular-nums">{r.time}</span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-gray-900 truncate">{r.who}</span>
              <span className="block text-[13px] text-gray-500 truncate">{r.what} · {r.where}</span>
            </span>
          </li>
        ))}
      </ul>
      {isModuleEnabled(clinic, 'online_booking') && (
        <div className="px-5 py-3.5 border-t border-amber-100 bg-amber-50 text-[13px] text-amber-900">
          <span className="font-medium">{request.patient.full_name}</span> yarın {request.requested_time} için randevu istiyor.
        </div>
      )}
      <figcaption className="sr-only">Örnek verilerle bir günlük randevu listesi</figcaption>
    </figure>
  );
}
