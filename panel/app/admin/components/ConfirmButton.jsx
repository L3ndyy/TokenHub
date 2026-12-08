"use client";

// Deleting a key, a pool entry or a skill used to happen on the first click, with no
// way back. This button asks once, in plain words, and then submits as usual.
export default function ConfirmButton({ message, children, ...rest }) {
  return (
    <button
      type="submit"
      {...rest}
      onClick={(event) => {
        if (!window.confirm(message)) {
          event.preventDefault();
        }
      }}
    >
      {children}
    </button>
  );
}
