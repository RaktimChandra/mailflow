import '@fontsource-variable/inter';
import '@fontsource/silkscreen/400.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Toaster } from 'sonner';

export const metadata: Metadata = {
  title: { default: 'MailFlow', template: '%s | MailFlow' },
  description: 'Schedule outreach emails at scale with per-mailbox rate limits.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Toaster position="bottom-right" richColors closeButton />
      </body>
    </html>
  );
}
