"use client";

import { useEffect, useState } from "react";

/**
 * A dashboard section that folds away. The panel had grown into one long scroll, so the
 * secondary blocks (archive, skill list, journal) start closed and open from the rail.
 * `defaultOpen` keeps the working sets visible on the first visit.
 */
export default function Fold({ id, title, count, hint, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    const sync = () => {
      if (window.location.hash === `#${id}`) {
        setOpen(true);
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [id]);

  return (
    <section id={id} className={open ? "fold open" : "fold"}>
      <h2>
        <button
          type="button"
          className="fold-head"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="fold-chevron" aria-hidden="true" />
          <span className="fold-title">{title}</span>
          {count != null && <span className="fold-count">{count}</span>}
        </button>
      </h2>
      {open && (
        <div className="fold-body">
          {hint && (
            <p className="hint" style={{ marginTop: -4 }}>
              {hint}
            </p>
          )}
          {children}
        </div>
      )}
    </section>
  );
}
