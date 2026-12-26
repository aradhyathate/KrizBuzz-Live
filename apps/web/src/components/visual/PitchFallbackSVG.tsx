import { buildTrajectoryConfig } from '@/lib/three/trajectory-math';

/**
 * Crisp 2D SVG pitch & trajectory fallback used for SSR, reduced-motion,
 * low-power fallback, and WebGL context loss.
 */
export function PitchFallbackSVG({
  seq = 0,
  eventCode = null,
  className = '',
}: {
  seq?: number;
  eventCode?: string | null;
  className?: string;
}) {
  const cfg = buildTrajectoryConfig(seq, eventCode);
  const endX = 160 + cfg.endX * 22;
  const endY = 92 + cfg.endZ * 14;
  const ctrlY = Math.max(10, 82 - cfg.peakHeight * 30);

  return (
    <div
      className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl bg-gradient-to-b from-[#0C274C] to-[#081A33] ${className}`}
      aria-label={eventCode ? `Delivery trajectory: ${eventCode}` : 'Stadium pitch visual'}
    >
      <svg viewBox="0 0 320 120" className="h-full w-full max-w-[460px]" aria-hidden="true">
        <ellipse
          cx="160"
          cy="72"
          rx="135"
          ry="40"
          fill="rgba(255,255,255,0.04)"
          stroke="rgba(191,219,254,0.28)"
          strokeWidth="1.2"
        />
        <ellipse
          cx="160"
          cy="72"
          rx="88"
          ry="26"
          fill="none"
          stroke="rgba(191,219,254,0.22)"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <rect
          x="148"
          y="42"
          width="24"
          height="58"
          rx="3"
          fill="rgba(255,255,255,0.12)"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="1"
        />
        <line x1="145" y1="48" x2="175" y2="48" stroke="#e2e8f0" strokeWidth="1.2" opacity="0.7" />
        <line x1="145" y1="92" x2="175" y2="92" stroke="#e2e8f0" strokeWidth="1.2" opacity="0.7" />
        <path
          d={`M 160 92 Q ${(160 + endX) / 2} ${ctrlY} ${endX} ${endY}`}
          fill="none"
          stroke={cfg.colorHex}
          strokeWidth={cfg.intensity === 'six' ? '3' : '2.2'}
          strokeLinecap="round"
        />
        <circle cx={endX} cy={endY} r={cfg.intensity === 'idle' ? 3.5 : 5} fill={cfg.colorHex} />
        <circle cx="160" cy="92" r="3" fill="#ffffff" opacity="0.9" />
      </svg>
      {eventCode ? (
        <span
          className="absolute bottom-2 right-2.5 rounded-full border border-white/20 bg-sapphire-deep/85 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
          style={{ color: cfg.colorHex }}
        >
          {eventCode === 'W'
            ? 'Wicket'
            : eventCode === '6'
              ? 'Six!'
              : eventCode === '4'
                ? 'Four!'
                : `Ball ${eventCode}`}
        </span>
      ) : null}
    </div>
  );
}
