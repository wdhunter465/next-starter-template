'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Legacy path. /membership is the canonical destination for abandoned /social links (#5637). */
export default function SocialRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/membership');
  }, [router]);

  return (
    <main style={{ padding: '40px 16px', maxWidth: 720, margin: '0 auto' }}>
      <p>Redirecting to membership...</p>
    </main>
  );
}
