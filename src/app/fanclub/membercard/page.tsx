'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Legacy path. /membership is the canonical membership page (#5629); it handles sign-in gating. */
export default function MemberCardRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/membership');
  }, [router]);

  return (
    <main style={{ padding: '40px 16px', maxWidth: 720, margin: '0 auto' }}>
      <p>Redirecting to your membership card…</p>
    </main>
  );
}
