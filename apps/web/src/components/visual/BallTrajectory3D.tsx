'use client';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { PitchFallbackSVG } from '@/components/visual/PitchFallbackSVG';
import { registerTickerTask } from '@/lib/motion/gsap-registry';
import { disposeObjectTree, disposeRenderer } from '@/lib/three/dispose';
import { buildTrajectoryConfig } from '@/lib/three/trajectory-math';

interface BallTrajectory3DProps {
  seq: number;
  eventCode: string | null;
  replayed?: boolean;
  className?: string;
}

/**
 * Lightweight controlled 2.5D/3D stadium pitch, stitched cricket ball,
 * boundary trajectory arc, and pooled particle bursts — driven exclusively
 * by the centralized gsap.ticker loop.
 */
export default function BallTrajectory3D({
  seq,
  eventCode,
  replayed = false,
  className = '',
}: BallTrajectory3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const eventStateRef = useRef<{
    seq: number;
    eventCode: string | null;
    progress: number;
    burst: number;
    dirty: boolean;
  }>({ seq, eventCode, progress: 0, burst: 0, dirty: true });

  // Update visual target strictly from WS events (suppressed on replay)
  useEffect(() => {
    if (replayed) {
      eventStateRef.current = { seq, eventCode, progress: 1, burst: 0, dirty: true };
      return;
    }
    eventStateRef.current = { seq, eventCode, progress: 0, burst: 1, dirty: true };
  }, [seq, eventCode, replayed]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const isMobile = window.innerWidth < 768;
    const particleCount = isMobile ? 24 : 60;
    const maxDpr = isMobile ? 1.5 : 2;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isMobile,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      setContextLost(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.setSize(container.clientWidth || 320, container.clientHeight || 140, false);
    container.appendChild(renderer.domElement);

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => setContextLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const width = container.clientWidth || 320;
    const height = container.clientHeight || 140;
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 4.3, 8.2);
    camera.lookAt(0, 0.4, -1.2);

    // Subtle stadium broadcast lighting
    scene.add(new THREE.AmbientLight(0xd1fae5, 0.8));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(4, 8, 5);
    scene.add(keyLight);

    // Stadium outfield oval & inner 30-yard ring (Ivory & Sapphire broadcast palette)
    const outfieldGeo = new THREE.CircleGeometry(5.1, 48);
    const outfieldMat = new THREE.MeshBasicMaterial({
      color: 0x0c274c,
      transparent: true,
      opacity: 0.9,
    });
    const outfield = new THREE.Mesh(outfieldGeo, outfieldMat);
    outfield.rotation.x = -Math.PI / 2;
    scene.add(outfield);

    const ringGeo = new THREE.RingGeometry(4.95, 5.05, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.35,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    scene.add(ring);

    // Pitch strip
    const pitchGeo = new THREE.PlaneGeometry(0.9, 3.6);
    const pitchMat = new THREE.MeshBasicMaterial({ color: 0x2e2b24 });
    const pitch = new THREE.Mesh(pitchGeo, pitchMat);
    pitch.rotation.x = -Math.PI / 2;
    pitch.position.set(0, 0.02, -0.4);
    scene.add(pitch);

    // Cricket ball (leather red + seam accent)
    const ballGroup = new THREE.Group();
    const ballGeo = new THREE.SphereGeometry(0.18, 20, 20);
    const ballMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.35,
      metalness: 0.15,
    });
    const ballMesh = new THREE.Mesh(ballGeo, ballMat);
    ballGroup.add(ballMesh);

    const seamGeo = new THREE.TorusGeometry(0.182, 0.016, 8, 28);
    const seamMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const seam = new THREE.Mesh(seamGeo, seamMat);
    seam.rotation.x = Math.PI / 2.2;
    ballGroup.add(seam);
    ballGroup.position.set(0, 0.25, 1.1);
    scene.add(ballGroup);

    // Dynamic trajectory line buffer
    const ARC_POINTS = 32;
    const arcPositions = new Float32Array(ARC_POINTS * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPositions, 3));
    const arcMat = new THREE.LineBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.9,
    });
    const arcLine = new THREE.Line(arcGeo, arcMat);
    scene.add(arcLine);

    // Pre-allocated particle pool (zero GC allocations per ball)
    const particlePositions = new Float32Array(particleCount * 3);
    const particleVelocities = new Float32Array(particleCount * 3);
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x34d399,
      size: isMobile ? 0.12 : 0.15,
      transparent: true,
      opacity: 0,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    let activeCfg = buildTrajectoryConfig(seq, eventCode);
    let curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0.25, 1.1),
      new THREE.Vector3(0, activeCfg.peakHeight, -0.6),
      new THREE.Vector3(activeCfg.endX, 0.18, activeCfg.endZ),
    );

    const resetParticles = (origin: THREE.Vector3, colorHex: string, active: boolean) => {
      pMat.color.set(colorHex);
      pMat.opacity = active ? 0.95 : 0;
      for (let i = 0; i < particleCount; i += 1) {
        const i3 = i * 3;
        particlePositions[i3] = origin.x;
        particlePositions[i3 + 1] = origin.y;
        particlePositions[i3 + 2] = origin.z;
        const theta = (i / particleCount) * Math.PI * 2;
        const speed = 0.03 + (i % 5) * 0.012;
        particleVelocities[i3] = Math.cos(theta) * speed;
        particleVelocities[i3 + 1] = 0.04 + (i % 4) * 0.018;
        particleVelocities[i3 + 2] = Math.sin(theta) * speed;
      }
      pGeo.attributes.position!.needsUpdate = true;
    };

    const rebuildArc = () => {
      activeCfg = buildTrajectoryConfig(eventStateRef.current.seq, eventStateRef.current.eventCode);
      arcMat.color.set(activeCfg.colorHex);
      const start = new THREE.Vector3(0, 0.25, 1.1);
      const mid = new THREE.Vector3(activeCfg.endX * 0.45, activeCfg.peakHeight, -0.5);
      const end = new THREE.Vector3(activeCfg.endX, 0.18, activeCfg.endZ);
      curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const pts = curve.getPoints(ARC_POINTS - 1);
      for (let i = 0; i < ARC_POINTS; i += 1) {
        const p = pts[i]!;
        arcPositions[i * 3] = p.x;
        arcPositions[i * 3 + 1] = p.y;
        arcPositions[i * 3 + 2] = p.z;
      }
      arcGeo.attributes.position!.needsUpdate = true;
      const shouldBurst =
        eventStateRef.current.burst > 0 &&
        (activeCfg.intensity === 'boundary' ||
          activeCfg.intensity === 'six' ||
          activeCfg.intensity === 'wicket');
      resetParticles(end, activeCfg.colorHex, shouldBurst);
      eventStateRef.current.dirty = false;
    };

    let visible = true;
    const observer = new IntersectionObserver(
      (entries) => {
        visible = Boolean(entries[0]?.isIntersecting);
      },
      { threshold: 0.05 },
    );
    observer.observe(container);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    const detachTicker = registerTickerTask((time, deltaMs) => {
      if (!visible) return;
      const dt = Math.min(deltaMs / 1000, 0.05);

      if (eventStateRef.current.dirty) {
        rebuildArc();
      }

      // Advance ball along trajectory smoothly
      if (eventStateRef.current.progress < 1) {
        eventStateRef.current.progress = Math.min(1, eventStateRef.current.progress + dt * 1.25);
      }
      const pos = curve.getPoint(eventStateRef.current.progress);
      ballGroup.position.copy(pos);
      ballGroup.rotation.x += dt * 4.5;
      ballGroup.rotation.z += dt * 2.2;

      // Subtle broadcast camera drift
      camera.position.x = Math.sin(time * 0.35) * 0.45;
      camera.lookAt(0, 0.4, -1.0);

      // Update pooled particles when fading out
      if (pMat.opacity > 0.01) {
        for (let i = 0; i < particleCount; i += 1) {
          const i3 = i * 3;
          particlePositions[i3]! += particleVelocities[i3]!;
          particlePositions[i3 + 1]! += particleVelocities[i3 + 1]!;
          particlePositions[i3 + 2]! += particleVelocities[i3 + 2]!;
          particleVelocities[i3 + 1]! -= 0.0025;
        }
        pGeo.attributes.position!.needsUpdate = true;
        pMat.opacity = Math.max(0, pMat.opacity - dt * 0.85);
      }

      renderer.render(scene, camera);
    });

    return () => {
      detachTicker();
      observer.disconnect();
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      disposeObjectTree(scene);
      disposeRenderer(renderer);
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (contextLost) {
    return <PitchFallbackSVG seq={seq} eventCode={eventCode} className={className} />;
  }

  return (
    <div
      ref={hostRef}
      className={`relative h-full w-full overflow-hidden rounded-xl bg-[#081A33]/90 ${className}`}
      aria-label={eventCode ? `3D trajectory for ${eventCode}` : '3D cricket stadium visual'}
    />
  );
}
