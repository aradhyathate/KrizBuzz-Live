import { describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import { queryKeys } from '../src/lib/query-keys.js';
import { disposeObjectTree, disposeRenderer } from '../src/lib/three/dispose.js';
import { buildTrajectoryConfig } from '../src/lib/three/trajectory-math.js';

describe('web foundation, motion & Three.js disposal', () => {
  it('generates deterministic TanStack Query keys', () => {
    expect(queryKeys.matches.balls('demo')).toEqual(['matches', 'demo', 'balls']);
    expect(queryKeys.matches.leaderboard('demo')).toEqual(['matches', 'demo', 'leaderboard']);
    expect(queryKeys.auth.me()).toEqual(['auth', 'me']);
  });

  it('produces deterministic Three.js trajectory configs by eventCode and seq', () => {
    const fourA = buildTrajectoryConfig(12, '4');
    const fourB = buildTrajectoryConfig(12, '4');
    expect(fourA).toEqual(fourB);
    expect(fourA.intensity).toBe('boundary');

    const six = buildTrajectoryConfig(15, '6');
    expect(six.intensity).toBe('six');
    expect(six.peakHeight).toBeGreaterThan(fourA.peakHeight);

    const wicket = buildTrajectoryConfig(16, 'W');
    expect(wicket.intensity).toBe('wicket');
    expect(wicket.colorHex).toBe('#ef4444');
  });

  it('disposes all Three.js geometries, single/array materials, and renderer resources', () => {
    const geoDisposeA = vi.fn();
    const matDisposeA = vi.fn();
    const geoDisposeB = vi.fn();
    const matDisposeB1 = vi.fn();
    const matDisposeB2 = vi.fn();
    const rendererDispose = vi.fn();

    const fakeRoot = {
      traverse(cb: (obj: unknown) => void) {
        cb({ geometry: { dispose: geoDisposeA }, material: { dispose: matDisposeA } });
        cb({
          geometry: { dispose: geoDisposeB },
          material: [{ dispose: matDisposeB1 }, { dispose: matDisposeB2 }],
        });
      },
    } as unknown as THREE.Object3D;

    const fakeRenderer = { dispose: rendererDispose } as unknown as THREE.WebGLRenderer;

    disposeObjectTree(fakeRoot);
    disposeRenderer(fakeRenderer);

    expect(geoDisposeA).toHaveBeenCalledTimes(1);
    expect(matDisposeA).toHaveBeenCalledTimes(1);
    expect(geoDisposeB).toHaveBeenCalledTimes(1);
    expect(matDisposeB1).toHaveBeenCalledTimes(1);
    expect(matDisposeB2).toHaveBeenCalledTimes(1);
    expect(rendererDispose).toHaveBeenCalledTimes(1);
  });

  it('registers and detaches GSAP ticker callbacks cleanly without leaks', async () => {
    const { registerTickerTask } = await import('../src/lib/motion/gsap-registry.js');
    const taskA = vi.fn();
    const taskB = vi.fn();
    const detachA = registerTickerTask(taskA);
    const detachB = registerTickerTask(taskB);
    expect(typeof detachA).toBe('function');
    expect(typeof detachB).toBe('function');
    detachA();
    detachB();
    // Double-detach must be a safe no-op
    expect(() => detachA()).not.toThrow();
  });
});
