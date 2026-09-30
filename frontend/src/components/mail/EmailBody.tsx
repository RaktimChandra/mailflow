'use client';

import { useEffect, useRef, useState } from 'react';

const FRAME_CSS = `
  body { margin: 0; font: 15px/1.6 'Inter Variable', system-ui, sans-serif; color: #3f3f46; word-wrap: break-word; }
  p { margin: 0 0 .75em; } ul, ol { padding-left: 1.4em; } blockquote { border-left: 3px solid #e7e7ea; margin-left: 0; padding-left: .9em; color: #71717a; }
  a { color: #17803f; }
`;

/**
 * Renders the email in a sandboxed iframe. The HTML is already sanitised by the
 * API; the sandbox (no scripts, no forms, no top navigation) is a second wall,
 * and it also keeps the email's styles from leaking into the app.
 */
export function EmailBody({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(160);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    const measure = () => {
      const doc = frame.contentDocument;
      if (doc?.body) setHeight(Math.max(120, doc.documentElement.scrollHeight));
    };
    frame.addEventListener('load', measure);
    return () => frame.removeEventListener('load', measure);
  }, [html]);

  return (
    <iframe
      ref={ref}
      title="Email body"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={`<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${html}</body></html>`}
      style={{ height }}
      className="w-full border-0"
    />
  );
}
