'use client';

import { useEffect, useRef } from 'react';
import { useBackdropSettings } from '@/lib/backdrop-settings';

/** Animated contour-line video (forward, then reversed, so the loop has no jump) used as the Home background. */
export function HomeBackdrop() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [settings] = useBackdropSettings();
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const applyRate = () => {
      video.playbackRate = settings.speed;
    };
    applyRate();
    video.addEventListener('play', applyRate);
    return () => video.removeEventListener('play', applyRate);
  }, [settings.speed]);

  // 60% darkness keeps the original 0.24 opacity; 0% gives 0.6, 100% hides the lines.
  const opacity = ((1 - settings.darkness / 100) * 0.6).toFixed(3);

  return (
    <div
      aria-hidden
      className="home-backdrop pointer-events-none fixed inset-x-0 bottom-0 top-14 z-0 overflow-hidden"
      style={{ '--backdrop-video-opacity': opacity } as React.CSSProperties}
    >
      <video
        ref={videoRef}
        className="home-backdrop-video"
        src="/home-backdrop.mp4"
        autoPlay={!reduceMotion}
        loop
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        tabIndex={-1}
      />
    </div>
  );
}
