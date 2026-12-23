'use client';

import { useEffect, useRef } from 'react';

const PLAYBACK_RATE = 0.25;

/** Animated contour-line video used as the Home background; blending hides its black backdrop. */
export function HomeBackdrop() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const applyRate = () => {
      video.playbackRate = PLAYBACK_RATE;
    };
    applyRate();
    video.addEventListener('play', applyRate);
    return () => video.removeEventListener('play', applyRate);
  }, []);

  return (
    <div aria-hidden className="home-backdrop pointer-events-none fixed inset-x-0 bottom-0 top-14 z-0 overflow-hidden">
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
