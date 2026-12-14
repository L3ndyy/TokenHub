'use client';

import { useId } from 'react';

/** The TokenHub mark: a cloud whose eyes are holes, so one colour works on any background. */
export function CloudMark({ className }: { className?: string }) {
  // Ids must be unique per instance: several marks can share a page.
  const maskId = `cloud-eyes-${useId().replace(/:/g, '')}`;

  const cloud = (
    <>
      <circle cx="46" cy="64" r="21" />
      <circle cx="74" cy="54" r="27" />
      <circle cx="92" cy="72" r="17" />
      <rect x="38" y="64" width="58" height="25" rx="12.5" />
    </>
  );

  return (
    <svg
      viewBox="19 21 96 74"
      className={className}
      fill="currentColor"
      role="img"
      aria-label="Token Hub"
    >
      <defs>
        <mask id={maskId}>
          <g fill="#fff">{cloud}</g>
          <g fill="#000">
            <circle cx="57" cy="66" r="5.6" />
            <circle cx="77" cy="66" r="5.6" />
          </g>
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>{cloud}</g>
    </svg>
  );
}
