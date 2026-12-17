import type { Metadata } from 'next';
import { Shell } from '@/le/Shell';

// Its own frame, outside the CRM menu. Nothing links here: staff who need it open /console directly.
export const metadata: Metadata = { title: 'Console', robots: { index: false, follow: false } };

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return <Shell standalone>{children}</Shell>;
}
