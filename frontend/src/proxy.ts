import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'mf_session';
const APP_PATHS = ['/scheduled', '/sent', '/compose', '/emails'];

/**
 * Fast-path routing only. The API verifies the session signature on every
 * request; here we just avoid flashing app chrome to a signed-out visitor
 * and skip the login page for someone who is already signed in.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = req.cookies.has(SESSION_COOKIE);

  if (!hasSession && APP_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.redirect(new URL('/login', req.url));
  }
  if (hasSession && pathname === '/login' && !req.nextUrl.searchParams.has('error')) {
    return NextResponse.redirect(new URL('/scheduled', req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/login', '/scheduled/:path*', '/sent/:path*', '/compose/:path*', '/emails/:path*'],
};
