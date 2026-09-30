'use client';

import { Clock, Send } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCounts } from '@/lib/hooks';
import type { User } from '@/lib/types';
import { SlackCard } from './SlackCard';
import { Logo } from './ui/Logo';
import { UserMenu } from './UserMenu';

const NAV = [
  { href: '/scheduled', label: 'Scheduled', icon: Clock, count: 'scheduled' as const },
  { href: '/sent', label: 'Sent', icon: Send, count: 'sent' as const },
];

export function Sidebar({ user, onNavigate }: { user: User; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { data: counts } = useCounts();

  return (
    <div className="flex h-full flex-col gap-5 px-4 py-6">
      <div className="px-2">
        <Logo />
      </div>
      <UserMenu user={user} />
      <Link href="/compose" onClick={onNavigate} className="btn-outline w-full py-2.5">
        Compose
      </Link>

      <nav aria-label="Mailboxes">
        <p className="mb-2 px-3 text-xs font-medium tracking-wide text-faint">CORE</p>
        <ul className="space-y-1">
          {NAV.map(({ href, label, icon: Icon, count }) => {
            const active = pathname.startsWith(href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                    active ? 'bg-brand-soft font-semibold text-ink' : 'text-body hover:bg-subtle'
                  }`}
                >
                  <Icon className={`size-4 ${active ? 'text-brand' : 'text-muted'}`} aria-hidden="true" />
                  <span className="flex-1">{label}</span>
                  <span className="text-xs tabular-nums text-muted">{counts ? counts[count].toLocaleString() : ''}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="mt-auto">
        <SlackCard />
      </div>
    </div>
  );
}
