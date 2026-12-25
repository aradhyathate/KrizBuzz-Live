'use client';

import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { useRef } from 'react';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';

export function PageTransition({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      ensureGsapRegistered();
      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        gsap.fromTo(
          ref.current,
          { opacity: 0, y: 10 },
          {
            opacity: 1,
            y: 0,
            duration: MOTION.dur.ui,
            ease: MOTION.ease.snap,
            clearProps: 'transform',
          },
        );
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  return <div ref={ref}>{children}</div>;
}
