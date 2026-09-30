'use client';

import { Upload, X } from 'lucide-react';
import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { collectRecipients, parseRecipientFile, splitTyped } from '@/lib/recipients';
import { plural } from '@/lib/format';

const VISIBLE_CHIPS = 3;

/**
 * "To" line from the Figma: chips for the first few addresses, a "+N" chip for
 * the rest, and "Upload List" for CSV files. Typing or pasting also works:
 * addresses separated by commas, spaces or new lines become chips.
 */
export function RecipientField({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [lastUpload, setLastUpload] = useState<{ name: string; added: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const add = (candidates: string[]) => {
    const r = collectRecipients(candidates, value);
    if (r.valid.length) onChange([...value, ...r.valid]);
    return r;
  };

  const commitDraft = () => {
    if (!draft.trim()) return;
    const r = add(splitTyped(draft));
    if (r.invalid) toast.error(`${plural(r.invalid, 'entry', 'entries')} not added: not a valid email address.`);
    setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (['Enter', ',', ';', 'Tab'].includes(e.key) && draft.trim()) {
      e.preventDefault();
      commitDraft();
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (/[\s,;]/.test(text.trim())) {
      e.preventDefault();
      const r = add(splitTyped(text));
      toast.success(`Added ${plural(r.valid.length, 'recipient')}${r.invalid ? `, skipped ${r.invalid} invalid` : ''}.`);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const found = await parseRecipientFile(file);
      const r = add(found);
      setLastUpload({ name: file.name, added: r.valid.length });
      if (r.valid.length === 0) toast.error(`No new email addresses found in ${file.name}.`);
      else {
        const extras = [r.duplicates ? `${r.duplicates} duplicates` : '', r.invalid ? `${r.invalid} invalid` : ''].filter(Boolean).join(', ');
        toast.success(`${plural(r.valid.length, 'email')} added from ${file.name}${extras ? ` (${extras} skipped)` : ''}.`);
      }
    } catch {
      toast.error('That file could not be read. Upload a .csv or .txt file.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const shown = expanded ? value : value.slice(0, VISIBLE_CHIPS);
  const hidden = value.length - shown.length;

  return (
    <div>
      <div className="flex items-start gap-3">
        <div className="flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {shown.map((email) => (
            <span key={email} className="inline-flex max-w-full items-center gap-1 rounded-full border border-brand-line bg-brand-soft py-0.5 pl-2.5 pr-1 text-xs text-brand-strong">
              <span className="truncate">{email}</span>
              <button type="button" onClick={() => onChange(value.filter((v) => v !== email))} className="rounded-full p-0.5 hover:bg-white" aria-label={`Remove ${email}`}>
                <X className="size-3" />
              </button>
            </span>
          ))}
          {hidden > 0 ? (
            <button type="button" onClick={() => setExpanded(true)} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-medium text-body hover:bg-subtle">
              +{hidden.toLocaleString()}
            </button>
          ) : null}
          {expanded && value.length > VISIBLE_CHIPS ? (
            <button type="button" onClick={() => setExpanded(false)} className="px-1 text-xs text-muted hover:text-ink">
              Show less
            </button>
          ) : null}
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onBlur={commitDraft}
            placeholder={value.length ? '' : 'recipient@example.com'}
            aria-label="Add recipients"
            className="min-w-[180px] flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-faint"
          />
        </div>
        <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-brand hover:bg-brand-soft">
          <Upload className="size-4" aria-hidden="true" />
          Upload List
        </button>
        <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      </div>
      {value.length > 0 ? (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs text-muted">
          <span className="font-medium text-ink">{plural(value.length, 'recipient')}</span>
          {lastUpload ? <span>{plural(lastUpload.added, 'email')} from {lastUpload.name}</span> : null}
          <button type="button" onClick={() => onChange([])} className="hover:text-ink hover:underline">
            Clear all
          </button>
        </p>
      ) : null}
    </div>
  );
}
