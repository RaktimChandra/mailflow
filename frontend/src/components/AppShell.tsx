'use client';

import { Menu, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useMe } from '@/lib/hooks';
import { Sidebar } from './Sidebar';
import { Logo } from './ui/Logo';
import { Spinner } from './ui/Spinner';

const DrawerContext = createContext<() => void>(() => undefined);
/** Lets page headers open the navigation drawer on small screens. */
export const useOpenDrawer = () => useContext(DrawerContext);

export function MobileMenuButton() {
  const open = useOpenDrawer();
  return (
    <button type="button" onClick={open} className="icon-btn lg:hidden" aria-label="Open navigation">
      <Menu className="size-5" />
    </button>
  );
}

/**
 * Authenticated frame. The session is verified by the API on every request;
 * this guard only decides what to render while that answer is in flight.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { data, error, isLoading } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    if (error?.status === 401) router.replace('/login?error=session_expired');
  }, [error, router]);

  useEffect(() => setDrawer(false), [pathname]);

  if (isLoading || error?.status === 401) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <Logo href="/login" />
        <p className="text-sm text-muted">{error?.message ?? 'Could not load your account.'}</p>
        <button type="button" className="btn-outline" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }

  return (
    <DrawerContext.Provider value={() => setDrawer(true)}>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-[272px] shrink-0 border-r border-line lg:block">
          <Sidebar user={data.user} />
        </aside>

        {drawer ? (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <button type="button" className="absolute inset-0 bg-black/30" aria-label="Close navigation" onClick={() => setDrawer(false)} />
            <aside className="absolute inset-y-0 left-0 w-[280px] bg-white shadow-xl">
              <button type="button" onClick={() => setDrawer(false)} className="icon-btn absolute right-3 top-5" aria-label="Close navigation">
                <X className="size-5" />
              </button>
              <Sidebar user={data.user} onNavigate={() => setDrawer(false)} />
            </aside>
          </div>
        ) : null}

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </DrawerContext.Provider>
  );
}
