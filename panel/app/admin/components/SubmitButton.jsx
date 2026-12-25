"use client";

import { useFormStatus } from "react-dom";

/** Primary form action with a built-in pending state, so slow saves never look ignored. */
export default function SubmitButton({ children, pendingText = "Сохраняем…", className = "primary", ...rest }) {
  const { pending } = useFormStatus();
  return (
    <button {...rest} type="submit" className={className} disabled={pending || rest.disabled}>
      {pending ? pendingText : children}
    </button>
  );
}
