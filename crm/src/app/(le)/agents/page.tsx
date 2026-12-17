'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Agents } from '@/le/agents';

function Tab() { return <Agents tab={useSearchParams().get('tab') ?? 'all'} />; }
export default function Page() { return <Suspense><Tab /></Suspense>; }
