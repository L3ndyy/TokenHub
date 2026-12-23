'use client';

import { useEffect, useRef } from 'react';

type Star = {
  top: string;
  size: number;
  drift: number;
  start: number;
  delay: string;
  duration: string;
  tint: 'text' | 'accent' | 'ok';
};

/** Deterministic starfield so the layout stays stable between renders. */
function makeStars(count: number, seed: number, minDrift: number, maxDrift: number): Star[] {
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, (_, index) => {
    const drift = minDrift + next() * (maxDrift - minDrift);
    return {
      top: `${(next() * 96).toFixed(2)}%`,
      size: +(0.8 + next() * 1.6).toFixed(2),
      drift: +drift.toFixed(1),
      start: +(-(next() * drift)).toFixed(1),
      delay: `${(-next() * 9).toFixed(2)}s`,
      duration: `${(4 + next() * 5).toFixed(2)}s`,
      tint: index % 7 === 0 ? 'ok' : index % 4 === 0 ? 'accent' : 'text',
    };
  });
}

/** Far stars drift slower than near ones, and all of them slower than any cloud. */
const STAR_LAYERS = [
  { depth: 6, stars: makeStars(20, 7, 190, 260) },
  { depth: 14, stars: makeStars(16, 91, 150, 210) },
];

/** Clouds flow right-to-left; negative delays spread them across the screen on load. */
const CLOUDS = [
  { top: '4%', width: 26, duration: 150, delay: -40, depth: 6, opacity: 0.5 },
  { top: '24%', width: 13, duration: 100, delay: -70, depth: 14, opacity: 0.78 },
  { top: '42%', width: 20, duration: 130, delay: -95, depth: 9, opacity: 0.42 },
  { top: '60%', width: 9, duration: 82, delay: -18, depth: 22, opacity: 0.72 },
  { top: '74%', width: 16, duration: 115, delay: -60, depth: 12, opacity: 0.4 },
  { top: '14%', width: 7, duration: 74, delay: -33, depth: 26, opacity: 0.62 },
];

export function HomeBackdrop() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const layers = Array.from(node.querySelectorAll<HTMLElement>('[data-depth]'));
    let frame = 0;
    let last = 0;
    let x = 0;
    let y = 0;
    let targetX = 0;
    let targetY = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const k = 1 - Math.exp(-dt * 7);
      x += (targetX - x) * k;
      y += (targetY - y) * k;
      for (const layer of layers) {
        const depth = Number(layer.dataset.depth) || 0;
        layer.style.transform = `translate3d(${(x * depth).toFixed(2)}px, ${(y * depth).toFixed(2)}px, 0)`;
      }
      frame = Math.abs(targetX - x) > 0.001 || Math.abs(targetY - y) > 0.001 ? requestAnimationFrame(tick) : 0;
    };

    const kick = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      targetX = (event.clientX / window.innerWidth - 0.5) * 2;
      targetY = (event.clientY / window.innerHeight - 0.5) * 2;
      kick();
    };
    const reset = () => {
      targetX = 0;
      targetY = 0;
      kick();
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', reset);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', reset);
      window.removeEventListener('blur', reset);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={ref} aria-hidden className="home-backdrop pointer-events-none fixed inset-x-0 bottom-0 top-14 z-0 overflow-hidden">
      {STAR_LAYERS.map((layer) => (
        <div key={layer.depth} className="home-backdrop-layer" data-depth={layer.depth}>
          {layer.stars.map((star, index) => (
            <span
              key={index}
              className="home-star-track"
              style={{
                top: star.top,
                animationDuration: `${star.drift}s`,
                animationDelay: `${star.start}s`,
              }}
            >
              <span
                className={`home-star home-star-${star.tint}`}
                style={{
                  width: star.size,
                  height: star.size,
                  animationDelay: star.delay,
                  animationDuration: star.duration,
                }}
              />
            </span>
          ))}
        </div>
      ))}

      {CLOUDS.map((cloud, index) => (
        <div key={index} className="home-backdrop-layer" data-depth={cloud.depth}>
          <span
            className="home-cloud"
            style={{
              top: cloud.top,
              width: `${cloud.width}vw`,
              opacity: cloud.opacity,
              animationDuration: `${cloud.duration}s`,
              animationDelay: `${cloud.delay}s`,
            }}
          >
            <svg viewBox="19 21 96 74" fill="currentColor" className="home-cloud-mark">
              <circle cx="46" cy="64" r="21" />
              <circle cx="74" cy="54" r="27" />
              <circle cx="92" cy="72" r="17" />
              <rect x="38" y="64" width="58" height="25" rx="12.5" />
            </svg>
          </span>
        </div>
      ))}

      <div className="home-backdrop-layer" data-depth="16">
        <span className="home-moon" />
        <span className="home-sun" />
      </div>

      <div className="home-backdrop-vignette" />
    </div>
  );
}
