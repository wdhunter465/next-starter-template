'use client';

import Link from 'next/link';
import MembershipCardSection from '@/components/fanclub/MembershipCardSection';
import { useMemberSession } from '@/hooks/useMemberSession';

/**
 * /membership is the source of truth for membership-card information (#5629).
 * /fanclub/myprofile embeds the same MembershipCardSection as its lower half.
 * Visitors who are not signed in are sent to /join.
 */
export default function MembershipPage() {
  const { isLoading, isAuthenticated } = useMemberSession({ redirectTo: '/join' });

  if (isLoading || !isAuthenticated) {
    return null;
  }

  return (
    <main style={{ padding: '40px 16px', maxWidth: 960, margin: '0 auto' }}>
      <MembershipCardSection />
      <p style={{ marginTop: 24 }}>
        <Link href="/fanclub">Back to Fan Club Home</Link>
      </p>
    </main>
  );
}
