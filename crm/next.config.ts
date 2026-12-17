import path from 'node:path';
import type { NextConfig } from 'next';

const mode = process.env.NEXT_PUBLIC_MODE === 'live' ? 'live' : 'local';
const required =
  mode === 'live'
    ? ['NEXT_PUBLIC_LIVE_API_ORIGIN', 'NEXT_PUBLIC_LIVE_STUDENT_URL']
    : ['NEXT_PUBLIC_LOCAL_API_ORIGIN', 'NEXT_PUBLIC_LOCAL_STUDENT_URL'];

const missing = required.filter((key) => !process.env[key]);
if (missing.length > 0) {
  throw new Error(`NEXT_PUBLIC_MODE is "${mode}" but ${missing.join(' and ')} is not set. Check crm/.env`);
}

const config: NextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: path.join(process.cwd(), '..'),
  poweredByHeader: false,
  headers: async () => [{ source: '/:path*', headers: [
    { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'" },
    { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  ] }],
};

export default config;
