'use client';

import { useEffect, useRef, useState } from 'react';
import { toLocalInput } from '@/lib/format';

function tomorrowAt(hour: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d;
}

const PRESETS = [
  { label: 'Tomorrow', at: () => tomorrowAt(9), hint: '9:00 AM' },
  { label: 'Tomorrow, 10:00 AM', at: () => tomorrowAt(10) },
  { label: 'Tomorrow, 11:00 AM', at: () => tomorrowAt(11) },
  { label: 'Tomorrow, 3:00 PM', at: () => tomorrowAt(15) },
];

/** "Send Later" popover from the Figma: a date-time picker plus quick presets. */
export function SendLaterPopover({ open, onClose, onConfirm, busy }: { open: boolean; onClose: () => void; onConfirm: (at: Date) => void; busy: boolean }) {
  const [value, setValue] = useState(() => toLocalInput(new Date(Date.now() + 10 * 60_000)));
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const done = () => {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) return setError('Pick a date and time.');
    if (at.getTime() < Date.now() - 60_000) return setError('Pick a time in the future.');
    setError(null);
    onConfirm(at);
  };

  return (
    <div ref={ref} role="dialog" aria-label="Send later" className="absolute right-0 top-full z-30 mt-2 w-[300px] rounded-2xl border border-line bg-white p-4 shadow-xl shadow-black/5">
      <p className="text-sm font-semibold">Send Later</p>
      <label className="mt-3 block">
        <span className="sr-only">Pick date and time</span>
        <input type="datetime-local" value={value} min={toLocalInput(new Date())} onChange={(e) => setValue(e.target.value)} className="field" />
      </label>
      <ul className="mt-2">
        {PRESETS.map((p) => (
          <li key={p.label}>
            <button type="button" onClick={() => setValue(toLocalInput(p.at()))} className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-sm text-body hover:bg-subtle">
              {p.label}
              {p.hint ? <span className="text-xs text-faint">{p.hint}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {error ? <p className="mt-1 text-xs text-failed">{error}</p> : null}
      <p className="mt-2 text-xs text-faint">Times are in your timezone, {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-ghost">
          Cancel
        </button>
        <button type="button" onClick={done} disabled={busy} className="btn-outline">
          Done
        </button>
      </div>
    </div>
  );
}
