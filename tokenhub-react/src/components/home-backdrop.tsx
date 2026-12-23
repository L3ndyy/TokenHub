'use client';

/** Animated contour-line video used as the Home background; blending hides its black backdrop. */
export function HomeBackdrop() {
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  return (
    <div aria-hidden className="home-backdrop pointer-events-none fixed inset-x-0 bottom-0 top-14 z-0 overflow-hidden">
      <video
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
