'use client';

import { Suspense, use } from 'react';
import { useSearchParams } from 'next/navigation';
import { AgentDetail } from '@/le/agents';

function Tab({ id }: { id: string }) { return <AgentDetail id={id} tab={useSearchParams().get('tab') ?? 'students'} />; }
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <Suspense><Tab id={id} /></Suspense>; }
