import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VerifyDocument } from '@/components/VerifyDocument';
import '@/styles/le-fonts.css';
import '@/styles/le-ui.css';

export const metadata: Metadata = { title: 'Verify a signed document | La Europa Education' };

export default function VerifyPage() {
  return (
    <div className="le-ui portal" style={{ minHeight: '100vh', background: 'var(--soft)' }}>
      <main style={{ maxWidth: 680, margin: '0 auto', padding: '32px 20px 64px' }}>
        <Suspense><VerifyDocument /></Suspense>
      </main>
    </div>
  );
}
