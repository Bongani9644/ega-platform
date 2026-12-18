import type { NextConfig } from 'next';

import { contentSecurityPolicy } from './src/lib/csp';

const dev = process.env.NODE_ENV !== 'production';

const securityHeaders = [
  ...((process.env.APP_URL ?? '').startsWith('https://') ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  experimental: {
    // Document uploads go through Server Actions; the API itself limits files to 15 MB.
    serverActions: { bodySizeLimit: '16mb' },
  },
  async headers() {
    // Signed-in areas get their policy from src/proxy.ts at run time, because it names the identity provider for sign-out.
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/((?!app(?:/|$)|invitations|files).*)', headers: [{ key: 'Content-Security-Policy', value: contentSecurityPolicy({ dev }) }] },
    ];
  },
};

export default config;
