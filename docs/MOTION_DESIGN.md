# Krikbuzz Live — Motion & 3D Visual Design Architecture

> **Stack:** GSAP 3 (`Core`, `ScrollTrigger`, `quickTo`, `ticker`) · `@gsap/react` (`useGSAP`) · Three.js (lazy-loaded controlled 2D/3D effects) · Tailwind CSS + shadcn/ui
> **Core Principle:** Broadcast-grade polish that **clarifies live cricket moments** without ever delaying score updates, starving mobile GPUs, or compromising accessibility.

---

## 1. Non-Negotiable Motion Guardrails

1. **DOM Scoreboard Always Wins:** Incoming WebSocket `ball` messages immediately commit runs, wickets, overs, and run rate to state/DOM. Animations consume visual events asynchronously from a bounded event queue.
2. **Zero Competing `requestAnimationFrame` Loops:** All Three.js frame ticks and GSAP timelines run on the **single centralized `gsap.ticker`** managed in `apps/web/src/lib/motion/gsap-registry.ts`.
3. **Strict Replay Coalescing:** When a client reconnects and receives missed deliveries marked `replayed: true`, celebratory bursts, trajectory arcs, and score flip timelines are **strictly suppressed**. Only the final settled state updates smoothly once `replay_complete` arrives.
4. **Composite-Only Properties:** Animate exclusively `transform`, `opacity`, and controlled SVG/WebGL uniforms—never `width`, `height`, `top`, `left`, or layout-thrashing box properties (prevents CLS and jank).
5. **Accessibility First:** `prefers-reduced-motion: reduce` disables kinetic timelines and 3D particle/camera motion via `gsap.matchMedia()`, preserving crisp static cues and `aria-live="polite"` announcements. No flashing effects exceeding 3 Hz.

---

## 2. GSAP 3 + `@gsap/react` Lifecycle Architecture

### 2.1 Centralized Registry (`apps/web/src/lib/motion/gsap-registry.ts`)
- Registers `ScrollTrigger` and `useGSAP` **exactly once** on the client (guarded against SSR and React StrictMode double-mounts).
- Defines shared easing/duration tokens so motion language stays cohesive:
  - `MOTION.ease.snap`: `"power3.out"` (scoreboard flips, drawer snaps, tab indicators)
  - `MOTION.ease.impact`: `"back.out(1.6)"` (boundary `4`/`6` badge pop)
  - `MOTION.ease.ambient`: `"sine.inOut"` (live indicator pulse, subtle camera drift)
  - `MOTION.dur.micro`: `0.18s` · `MOTION.dur.ui`: `0.32s` · `MOTION.dur.event`: `0.65s`
- Exports a **ticker subscriber registry** (`registerTickerTask(fn)` / `unregisterTickerTask(fn)`) that automatically pauses callbacks when `document.hidden === true`, avoiding background battery drain.
- Disables lag smoothing surprises on resume (`gsap.ticker.lagSmoothing(500, 33)`).

### 2.2 React Component Lifecycle with `@gsap/react`
- Every animated component uses `useGSAP(..., { scope: containerRef, dependencies: [...] })` instead of raw `useEffect` + manual `gsap.killTweensOf`.
  - **Automatic scoping:** Selector strings inside `useGSAP` only match descendants of `containerRef`.
  - **Automatic cleanup:** Unmounting a component or switching Next.js App Router routes automatically reverts inline styles, kills timelines, and destroys component-owned `ScrollTrigger` instances—eliminating memory leaks and React StrictMode glitches.
- **Event handlers (`contextSafe`):** Pointer hover/tilt handlers (`quickTo`), click bursts, and imperative triggers are wrapped with `const { contextSafe } = useGSAP({ scope })` so tweens triggered after mount are still tracked and cleaned up cleanly on unmount.
- **`gsap.matchMedia()` Integration:** Splits animations cleanly into:
  - `(prefers-reduced-motion: no-preference) and (min-width: 768px)` — full desktop choreography + `quickTo` tilt
  - `(prefers-reduced-motion: no-preference) and (max-width: 767px)` — lightweight mobile choreography (shorter durations, reduced particle count, no pointer tilt)
  - `(prefers-reduced-motion: reduce)` — static instant swaps (`duration: 0`), static SVG fallback

### 2.3 Dynamic Feed & `ScrollTrigger` Hygiene
- Because live balls prepend continuously to the ball-by-ball feed:
  - Use **one-shot entrance animations** (`once: true`) for cards entering the viewport via `ScrollTrigger.batch()`.
  - Debounce `ScrollTrigger.refresh()` (`150ms`) after batch insertions or G2 innings summary card expansion—never call `refresh()` on every single incoming frame.
  - Scroll triggers live strictly on feed cards below the hero; the sticky scoreboard hero uses live WebSocket state + `Core`/`quickTo` rather than scroll scrubbing.

---

## 3. Event-to-Animation Choreography Matrix

| UI Surface / Event | GSAP Primitive | Duration | Mobile (375px) | Reduced Motion | Suppressed on `replayed: true`? |
|---|---|---|---|---|---|
| **Runs / Wickets / Over tick** | `Core` timeline + digit flip/scale | `0.25s` | Subtle scale pulse | Instant text update | Yes |
| **Boundary `4`** | `Core` emerald edge sweep + badge pop | `0.55s` | Edge glow + badge | Static green highlight | Yes |
| **Maximum `6`** | `Core` gold burst + trajectory arc | `0.75s` | Gold pulse + light arc | Static gold highlight | Yes |
| **Wicket (`W`)** | `Core` crimson impact flash (single pulse, < 2 Hz) + micro-shake | `0.65s` | Single red pulse | Static crimson banner | Yes |
| **Ball feed card entrance** | `ScrollTrigger.batch` (`y: 12 -> 0`, `opacity: 0 -> 1`) | `0.28s` | Opacity-only fade | Instant render | Yes (batch snap) |
| **Over summary / G2 Innings Summary** | `ScrollTrigger` reveal + staggered 3-highlight bullets | `0.45s` | Simple fade-in | Instant render | No (on first expand) |
| **Scoreboard hero / Prediction bucket hover** | `quickTo` (`x`, `y`, `rotateX`, `rotateY` subtle tilt) | Springy | Disabled (touch) | Disabled | N/A |
| **Prediction locked state** | `Core` lock icon snap + card dim | `0.22s` | Same | Instant border change | No |
| **Leaderboard rank move** | `Core` Y-offset transition + highlight chip | `0.35s` | Highlight chip only | Instant reorder | Yes |
| **WS Connection / Live pill** | `Core` ambient opacity breathe | `1.8s` loop | Same | Static solid dot | N/A |
| **Three.js trajectory render** | `gsap.ticker` driving frame loop | `0.9s` arc | 2D-projected low-poly arc | Static SVG pitch | Yes |

### Live Event Queue (Coalescing Burst Protection)
When multiple live balls arrive rapidly (e.g., admin `complete_over` or fast step test):
- Only the **latest pending visual event** plays in full; intermediate celebratory timelines are dropped/abbreviated so animations never fall behind the live score.
- Maximum queue depth: `1` active + `1` pending event.

---

## 4. Three.js Controlled 2D/3D Scene Architecture

Three.js is used **surgically** for controlled 2D/3D stadium/ball visual effects—never as a full-screen 3D game that bloats bundle size or heats phones.

### 4.1 Modules
```text
apps/web/src/
├── components/visual/
│   ├── StadiumHeroScene.tsx     # Lazy-loaded dynamic wrapper (ssr: false) + ErrorBoundary
│   ├── BallTrajectory3D.tsx     # Three.js renderer bound to gsap.ticker
│   └── PitchFallbackSVG.tsx     # Crisp 2D SVG pitch & arc fallback (SSR / reduced motion / no WebGL)
└── lib/three/
    ├── scene-config.ts          # Camera, lighting, palette tokens, device tier caps
    ├── trajectory-math.ts       # Deterministic Bezier/parabolic arcs keyed to eventCode & seed
    └── dispose.ts               # Explicit geometry, material, texture, renderer disposal helper
```

### 4.2 Scene Composition
- **Mode:** Controlled **2.5D orthographic/low-perspective** stadium pitch plane (minimal draw calls, crisp broadcast look):
  - Stylized pitch strip + crease lines + subtle concentric radar rings (matching app dark/emerald palette).
  - **Ballistic Arc (`TubeGeometry` or `Line2`-style dashed ribbon):** Parabolic arc from bowler crease to outcome zone (angled subtly across off/leg side via deterministic hash of `seq` so arcs look varied yet reproducible!).
  - **Outcome Color Encoding:** Dot/single (slate/white), `4` (emerald `#10b981` hitting boundary ring), `6` (amber/gold `#f59e0b` high parabolic loft), `W` (crimson `#ef4444` shattering stump markers), `WD`/`NB` (sky/amber wide indicator).
  - **Micro Particle Pool:** Pre-allocated `InstancedMesh` / `Points` buffer (max `60` particles desktop, `24` mobile) reused across boundaries and wickets—zero runtime GC allocations on every ball!
- **Camera Sway:** Driven subtly by GSAP `quickTo` normalized pointer coordinates on desktop only (`±2°` tilt cap).

### 4.3 Resource & Context Safety
- **Dynamic Import:** `next/dynamic(() => import('./BallTrajectory3D'), { ssr: false, loading: () => <PitchFallbackSVG /> })` keeps Three.js completely out of the initial critical JS bundle and SSR render.
- **DPR Cap:** `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))` (capped at `1.5` on narrow low-power mobile viewports if needed).
- **Visibility Pausing:** Combined `IntersectionObserver` (pause when scrolled out of view) + `document.visibilitychange` (pause when tab is backgrounded) automatically detaches the render callback from `gsap.ticker`.
- **Context Loss Fallback:** Attach `webglcontextlost` (`event.preventDefault()`) and `webglcontextrestored` listeners on the `<canvas>`. If WebGL fails to initialize or loses context permanently, cleanly flip to `<PitchFallbackSVG />` with zero thrown errors.
- **Disposal Discipline:** On unmount, call `disposeScene()` to dispose geometries, materials, textures, and `renderer.dispose()` + `renderer.forceContextLoss()` only when tearing down to prevent browser WebGL context exhaustion.

---

## 5. Responsive & Device Tiering Strategy

| Tier | Condition | Motion & 3D Profile |
|---|---|---|
| **Mobile (Default First)** | `< 768px` width (`375px` baseline) | Compact 2.5D hero canvas (`140px` height) or SVG toggle, `dpr <= 1.5`, max `24` particles, no `quickTo` hover tilt, simplified fade entrances. |
| **Tablet / Desktop** | `>= 768px` width | Full `200px–240px` hero canvas, `dpr <= 2`, max `60` particles, `quickTo` subtle pointer tilt, full `ScrollTrigger.batch` choreography. |
| **Reduced Motion / Low-Spec** | `prefers-reduced-motion: reduce` or WebGL unavailable | `<PitchFallbackSVG />` rendered with crisp static SVG arc for latest delivery; `duration: 0` state swaps; full feature parity. |

---

## 6. Performance Budget & Testing

- **Frame Budget:** `< 16.6ms` per frame on desktop, `< 20ms` on mid-tier mobile; zero main-thread tasks `> 50ms` triggered by animations during a live ball arrival.
- **JS Budget:** Three.js isolated in its own async chunk loaded after initial hydration; core scoreboard/feed interactive immediately.
- **Zero CLS:** Reserve explicit fixed aspect-ratio containers for hero canvas, scoreboard digits (`tabular-nums`), and commentary line placeholders so incoming async AI commentary never shifts layout.
- **Playwright Verification (Phase 7 & 9):**
  1. Emulate `reducedMotion: 'reduce'` → assert `<PitchFallbackSVG />` renders and no running infinite WebGL motion.
  2. Disable WebGL context / simulate `webglcontextlost` → assert seamless fallback to `<PitchFallbackSVG />` with zero console errors.
  3. Navigate `/matches/demo` → `/login` → `/matches/demo` repeatedly → assert zero duplicate `ScrollTrigger` instances and zero uncaught GSAP errors.
  4. Reconnect with 20 missed balls (`replayed: true`) → assert DOM immediately lands on final score without queued celebratory delays.

---

## 7. Implemented Animations & Triggering Events (Phase 10)

| Component / File | Primitive | Triggering Event | Reduced-Motion / Replay Behavior |
|---|---|---|---|
| `src/lib/motion/gsap-registry.ts` | GSAP `Core`, `ScrollTrigger`, `useGSAP`, centralized `gsap.ticker`, `scheduleScrollTriggerRefresh()` | Registered once on client; pauses automatically when `document.hidden` | `MOTION.media` queries drive `gsap.matchMedia()` across components |
| `src/hooks/useMotion.ts` (`useQuickToTilt`) | GSAP `quickTo` (`rotationX`, `rotationY`) | Pointer move/leave on desktop (`>= 768px`) | Disabled on mobile/touch & `prefers-reduced-motion: reduce` |
| `src/components/common/PageTransition.tsx` | `@gsap/react` `useGSAP` timeline | Route mount (`/matches/[id]`) | Skipped when reduced-motion is active |
| `src/app/page.tsx` (Landing Hero) | `useGSAP` stagger + `ScrollTrigger` (`once: true`) + lazy `StadiumHeroScene` | Initial landing mount & scrolling to capabilities grid | Static instant layout when reduced-motion is active |
| `src/components/scoreboard/ScoreboardHero.tsx` | `useGSAP` score pop, `quickTo` tilt, boundary/wicket gradient sweep & badge timeline, innings transition fade | **Live WebSocket `ball`** (`lastBall.seq`), `scorecard.inningsNumber`, `cycle` | **Strictly suppressed on `replayed: true`**; DOM score always updates immediately |
| `src/components/feed/BallFeed.tsx` | `ScrollTrigger.batch` (`once: true`), staggered summary reveal, debounced refresh | New ball prepended from WS (`topSeq`) or G2 `innings_summary` event | Clean static cards when reduced-motion is active |
| `src/components/predictions/PredictionPanel.tsx` | `useGSAP` micro-pop feedback | Prediction mutation success / `409` lock error | Instant status text when reduced-motion is active |
| `src/components/leaderboard/LeaderboardPanel.tsx` | `useGSAP` staggered row settle | Live WS `leaderboard` score/rank signature change | Instant reorder when reduced-motion is active |
| `src/components/visual/BallTrajectory3D.tsx` | Lazy Three.js (`next/dynamic`, `ssr: false`), outfield oval, pitch strip, rotating stitched cricket ball, Bezier arc, pooled particles (`24` mobile / `60` desktop), `gsap.ticker` | **Live WebSocket `ball`** (`seq`, `eventCode`) | `IntersectionObserver` + `document.hidden` pause; `webglcontextlost` → `<PitchFallbackSVG />`; replay suppresses particle burst; full `.dispose()` on unmount |
| `src/components/visual/PitchFallbackSVG.tsx` | Static 2D SVG pitch + trajectory arc | SSR loading, `prefers-reduced-motion: reduce`, or WebGL context loss | Full parity with zero WebGL cost |

