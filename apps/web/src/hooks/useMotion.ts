'use client';

import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { type RefObject, useEffect, useState } from 'react';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

/**
 * Desktop-only subtle 3D pointer tilt powered by GSAP quickTo.
 * Automatically disabled on mobile/touch viewports and when reduced-motion is active.
 */
export function useQuickToTilt(ref: RefObject<HTMLElement | null>, maxDeg = 2.5): void {
  useGSAP(
    () => {
      ensureGsapRegistered();
      const el = ref.current;
      if (!el) return;

      const mm = gsap.matchMedia();
      mm.add(MOTION.media.desktop, () => {
        gsap.set(el, { transformPerspective: 900, transformStyle: 'preserve-3d' });
        const rotX = gsap.quickTo(el, 'rotationX', { duration: 0.35, ease: 'power3.out' });
        const rotY = gsap.quickTo(el, 'rotationY', { duration: 0.35, ease: 'power3.out' });

        const onMove = (event: PointerEvent) => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          const px = (event.clientX - rect.left) / rect.width - 0.5;
          const py = (event.clientY - rect.top) / rect.height - 0.5;
          rotY(px * maxDeg * 2);
          rotX(-py * maxDeg * 2);
        };

        const onLeave = () => {
          rotX(0);
          rotY(0);
        };

        el.addEventListener('pointermove', onMove, { passive: true });
        el.addEventListener('pointerleave', onLeave, { passive: true });

        return () => {
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerleave', onLeave);
          gsap.set(el, { clearProps: 'transform' });
        };
      });

      return () => mm.revert();
    },
    { scope: ref, dependencies: [maxDeg] },
  );
}
