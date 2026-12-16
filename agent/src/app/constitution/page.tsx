import type { Metadata } from 'next';
import { LegalPage } from '@/le/Legal';

export const metadata: Metadata = { title: 'Agent Constitution | Vernyr' };
export default function Page() { return <LegalPage type="agent_agreement" />; }
