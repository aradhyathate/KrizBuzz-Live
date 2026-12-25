'use client';

import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

type TickerTask = (time: number, deltaTime: number, frame: number) => void;

let registered = false;
const tickerTasks = new Set<TickerTask>();
let tickerAttached = false;

export const MOTION = {
  ease: {
    snap: 'power3.out',
    impact: 'back.out(1.6)',
    ambient: 'sine.inOut',
  },
  dur: {
    micro: 0.18,
    ui: 0.32,
    event: 0.65,
  },
  media: {
    desktop: '(prefers-reduced-motion: no-preference) and (min-width: 768px)',
    mobile: '(prefers-reduced-motion: no-preference) and (max-width: 767px)',
    anyMotion: '(prefers-reduced-motion: no-preference)',
    reduced: '(prefers-reduced-motion: reduce)',
  },
} as const;

export function ensureGsapRegistered(): void {
  if (typeof window === 'undefined' || registered) return;
  gsap.registerPlugin(ScrollTrigger, useGSAP);
  gsap.ticker.lagSmoothing(500, 33);
  registered = true;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function runTickerTasks(time: number, deltaTime: number, frame: number): void {
  if (typeof document !== 'undefined' && document.hidden) return;
  tickerTasks.forEach((task) => task(time, deltaTime, frame));
}

export function registerTickerTask(task: TickerTask): () => void {
  ensureGsapRegistered();
  tickerTasks.add(task);
  if (!tickerAttached) {
    gsap.ticker.add(runTickerTasks);
    tickerAttached = true;
  }
  return () => {
    tickerTasks.delete(task);
    if (tickerTasks.size === 0 && tickerAttached) {
      gsap.ticker.remove(runTickerTasks);
      tickerAttached = false;
    }
  };
}

let refreshTimer: number | null = null;
export function scheduleScrollTriggerRefresh(delayMs = 150): void {
  if (typeof window === 'undefined') return;
  ensureGsapRegistered();
  if (refreshTimer !== null) window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    ScrollTrigger.refresh();
  }, delayMs);
}
