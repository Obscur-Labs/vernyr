import path from 'node:path';
import type { NextConfig } from 'next';

const mode = process.env.NEXT_PUBLIC_MODE === 'live' ? 'live' : 'local';
const key = mode === 'live' ? 'NEXT_PUBLIC_LIVE_API_ORIGIN' : 'NEXT_PUBLIC_LOCAL_API_ORIGIN';
if (!process.env[key]) {
  throw new Error(`NEXT_PUBLIC_MODE is "${mode}" but ${key} is not set. Check partner/.env`);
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
  ] }],
};

export default config;
