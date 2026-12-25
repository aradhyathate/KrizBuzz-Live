'use client';

import dynamic from 'next/dynamic';
import { PitchFallbackSVG } from '@/components/visual/PitchFallbackSVG';
import { usePrefersReducedMotion } from '@/hooks/useMotion';

const LazyBallTrajectory3D = dynamic(() => import('@/components/visual/BallTrajectory3D'), {
  ssr: false,
  loading: () => <PitchFallbackSVG />,
});

export function StadiumHeroScene({
  seq = 0,
  eventCode = null,
  replayed = false,
  className = '',
}: {
  seq?: number;
  eventCode?: string | null;
  replayed?: boolean;
  className?: string;
}) {
  const reducedMotion = usePrefersReducedMotion();

  if (reducedMotion) {
    return <PitchFallbackSVG seq={seq} eventCode={eventCode} className={className} />;
  }

  return (
    <LazyBallTrajectory3D
      seq={seq}
      eventCode={eventCode}
      replayed={replayed}
      className={className}
    />
  );
}
