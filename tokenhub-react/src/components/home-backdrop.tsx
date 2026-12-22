'use client';

import { useEffect, useRef } from 'react';

/** Small drifting dots with different parallax depths; lines come from the two pattern layers. */
const SPECKS = [
  { left: '14%', top: '22%', size: 3, depth: 26, color: 'var(--accent)', opacity: 0.45, delay: '0s', duration: '9s' },
  { left: '26%', top: '68%', size: 2, depth: 38, color: 'var(--text)', opacity: 0.35, delay: '-2s', duration: '11s' },
  { left: '38%', top: '16%', size: 2, depth: 18, color: 'var(--text)', opacity: 0.3, delay: '-4s', duration: '8s' },
  { left: '62%', top: '26%', size: 3, depth: 30, color: 'var(--accent)', opacity: 0.35, delay: '-1s', duration: '10s' },
  { left: '74%', top: '72%', size: 2, depth: 42, color: 'var(--text)', opacity: 0.4, delay: '-5s', duration: '12s' },
  { left: '86%', top: '38%', size: 3, depth: 22, color: 'var(--accent)', opacity: 0.4, delay: '-3s', duration: '9.5s' },
  { left: '54%', top: '84%', size: 2, depth: 34, color: 'var(--text)', opacity: 0.3, delay: '-6s', duration: '10.5s' },
  { left: '8%', top: '52%', size: 2, depth: 32, color: 'var(--accent)', opacity: 0.3, delay: '-2.5s', duration: '11.5s' },
] as const;

export function HomeBackdrop() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    let frame = 0;
    let x = 0;
    let y = 0;
    const apply = () => {
      frame = 0;
      node.style.setProperty('--px', x.toFixed(3));
      node.style.setProperty('--py', y.toFixed(3));
    };
    const onMove = (event: PointerEvent) => {
      x = (event.clientX / window.innerWidth - 0.5) * 2;
      y = (event.clientY / window.innerHeight - 0.5) * 2;
      if (!frame) frame = requestAnimationFrame(apply);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={ref} aria-hidden className="home-backdrop pointer-events-none fixed inset-x-0 bottom-0 top-14 z-0 overflow-hidden">
      <div className="home-backdrop-layer home-backdrop-grid" />
      <div className="home-backdrop-layer home-backdrop-dots" />
      <div className="home-backdrop-spot" />
      {SPECKS.map((speck, index) => (
        <span
          key={index}
          className="home-backdrop-speck"
          style={{ left: speck.left, top: speck.top, '--depth': `${speck.depth}px` } as React.CSSProperties}
        >
          <span
            className="home-backdrop-speck-dot"
            style={{
              width: speck.size,
              height: speck.size,
              background: speck.color,
              opacity: speck.opacity,
              animationDelay: speck.delay,
              animationDuration: speck.duration,
            }}
          />
        </span>
      ))}
    </div>
  );
}
