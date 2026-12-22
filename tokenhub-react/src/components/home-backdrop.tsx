'use client';

import { useEffect, useRef } from 'react';

type Star = {
  left: string;
  top: string;
  size: number;
  delay: string;
  duration: string;
  tint: 'text' | 'accent' | 'ok';
};

/** Deterministic starfield so the layout stays stable between renders. */
function makeStars(count: number, seed: number): Star[] {
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, (_, index) => ({
    left: `${(next() * 100).toFixed(2)}%`,
    top: `${(next() * 100).toFixed(2)}%`,
    size: +(0.9 + next() * 1.6).toFixed(2),
    delay: `${(-next() * 9).toFixed(2)}s`,
    duration: `${(4 + next() * 5).toFixed(2)}s`,
    tint: index % 7 === 0 ? 'ok' : index % 4 === 0 ? 'accent' : 'text',
  }));
}

const STAR_LAYERS = [
  { depth: 14, stars: makeStars(24, 7) },
  { depth: 28, stars: makeStars(18, 91) },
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
      <div className="home-backdrop-layer" data-depth="10">
        <span className="home-aurora home-aurora-1" />
        <span className="home-aurora home-aurora-2" />
        <span className="home-aurora home-aurora-3" />
      </div>

      <div className="home-backdrop-layer" data-depth="20">
        <span className="home-ribbon home-ribbon-1" />
        <span className="home-ribbon home-ribbon-2" />
      </div>

      {STAR_LAYERS.map((layer) => (
        <div key={layer.depth} className="home-backdrop-layer" data-depth={layer.depth}>
          {layer.stars.map((star, index) => (
            <span
              key={index}
              className={`home-star home-star-${star.tint}`}
              style={{
                left: star.left,
                top: star.top,
                width: star.size,
                height: star.size,
                animationDelay: star.delay,
                animationDuration: star.duration,
              }}
            />
          ))}
        </div>
      ))}

      <div className="home-backdrop-vignette" />
    </div>
  );
}
