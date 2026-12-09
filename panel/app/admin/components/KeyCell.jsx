"use client";

import { useState } from "react";

// A key is the one thing on this page that must not sit in plain sight by default:
// it is long, it wraps, and one careless screenshot leaks the client's access.
// The full value still comes from the server, the mask is only a view.
export default function KeyCell({ text }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  const mask = (value) =>
    value.length > 14 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setShown(true);
    }
  };

  return (
    <span className="key-cell">
      <span className="mono">{shown ? text : mask(text)}</span>
      <span className="key-actions">
        <button type="button" className="ghost" onClick={() => setShown((value) => !value)}>
          {shown ? "Скрыть" : "Показать"}
        </button>
        <button type="button" className="ghost" onClick={copy}>
          {copied ? "Скопировано" : "Копировать"}
        </button>
      </span>
    </span>
  );
}
