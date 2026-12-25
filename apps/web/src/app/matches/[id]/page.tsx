import { PageTransition } from '@/components/common/PageTransition';
import { MatchCentreClient } from '@/components/match/MatchCentreClient';

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PageTransition>
      <MatchCentreClient matchId={id} />
    </PageTransition>
  );
}
