import type { Metadata, Viewport } from 'next';
import { apiOrigin } from '@/lib/config';

export const metadata: Metadata = {
  title: 'Vernyr Agent Portal',
  description: 'Agent portal by Vernyr',
  robots: { index: false, follow: false },
  icons: { icon: '/brand/vernyr-icon.svg' },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = { themeColor: '#FFFFFF', width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head><link rel="preconnect" href={apiOrigin} crossOrigin="anonymous" /></head>
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
