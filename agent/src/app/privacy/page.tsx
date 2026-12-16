import type { Metadata } from 'next';
import { LegalPage } from '@/le/Legal';

export const metadata: Metadata = { title: 'Privacy Policy | Vernyr' };
export default function Page() { return <LegalPage type="web_privacy" />; }
