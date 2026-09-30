import type { NextConfig } from 'next';

/**
 * The browser only ever talks to its own origin. In production a reverse proxy
 * (Caddy) routes /api and /admin/queues to the API before requests reach Next.
 * In development, or when the web app is hosted separately (e.g. Vercel),
 * these rewrites forward the same paths, so cookies stay first-party either way.
 */
const apiOrigin = process.env.API_ORIGIN ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${apiOrigin}/api/:path*` },
      { source: '/admin/queues', destination: `${apiOrigin}/admin/queues` },
      { source: '/admin/queues/:path*', destination: `${apiOrigin}/admin/queues/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
