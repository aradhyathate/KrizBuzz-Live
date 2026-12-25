export interface TrajectoryConfig {
  colorHex: string;
  peakHeight: number;
  endX: number;
  endZ: number;
  intensity: 'idle' | 'normal' | 'boundary' | 'six' | 'wicket';
}

function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Computes a deterministic trajectory arc from delivery seq & eventCode
 * so identical deliveries always produce identical visual arcs.
 */
export function buildTrajectoryConfig(seq: number, eventCode: string | null): TrajectoryConfig {
  if (!eventCode) {
    return {
      colorHex: '#34d399',
      peakHeight: 0.9,
      endX: 0,
      endZ: -2.2,
      intensity: 'idle',
    };
  }

  const angle = (seededUnit(seq) - 0.5) * Math.PI * 1.1;

  if (eventCode === 'W') {
    return {
      colorHex: '#ef4444',
      peakHeight: 0.55,
      endX: 0,
      endZ: -2.0,
      intensity: 'wicket',
    };
  }

  if (eventCode === '6') {
    return {
      colorHex: '#f59e0b',
      peakHeight: 2.35,
      endX: Math.sin(angle) * 4.4,
      endZ: -Math.cos(angle) * 4.2,
      intensity: 'six',
    };
  }

  if (eventCode === '4') {
    return {
      colorHex: '#10b981',
      peakHeight: 0.72,
      endX: Math.sin(angle) * 3.8,
      endZ: -Math.cos(angle) * 3.6,
      intensity: 'boundary',
    };
  }

  if (eventCode.includes('Wd') || eventCode.includes('Nb')) {
    return {
      colorHex: '#38bdf8',
      peakHeight: 0.85,
      endX: eventCode.includes('Wd') ? 1.8 : -1.2,
      endZ: -2.8,
      intensity: 'normal',
    };
  }

  return {
    colorHex: '#94a3b8',
    peakHeight: 0.65,
    endX: Math.sin(angle) * 1.8,
    endZ: -2.2 - seededUnit(seq + 7) * 0.9,
    intensity: 'normal',
  };
}
