/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        'bg-subtle': 'var(--bg-subtle)',
        card: 'var(--card)',
        'card-hover': 'var(--card-hover)',
        rail: 'var(--rail)',
        border: 'var(--border)',
        'border-strong': 'var(--border-strong)',
        text: 'var(--text)',
        'text-2': 'var(--text-2)',
        muted: 'var(--muted)',
        accent: 'var(--accent)',
        'accent-hover': 'var(--accent-hover)',
        'accent-soft': 'var(--accent-soft)',
        'accent-ring': 'var(--accent-ring)',
        ok: 'var(--ok)',
        'ok-bg': 'var(--ok-bg)',
        'ok-bd': 'var(--ok-bd)',
        warn: 'var(--warn)',
        'warn-bg': 'var(--warn-bg)',
        'warn-bd': 'var(--warn-bd)',
        danger: 'var(--danger)',
        'danger-bg': 'var(--danger-bg)',
        'danger-bd': 'var(--danger-bd)',
        info: 'var(--info)',
        'info-bg': 'var(--info-bg)',
        'info-bd': 'var(--info-bd)',
      },
      borderRadius: {
        sm: 'var(--r-sm)',
        md: 'var(--r-md)',
        lg: 'var(--r-lg)',
      },
      boxShadow: {
        'shadow-2': 'var(--shadow-2)',
        'shadow-3': 'var(--shadow-3)',
      },
      transitionTimingFunction: {
        'ease-out': 'var(--ease-out)',
        'ease': 'var(--ease)',
      },
      fontFamily: {
        sans: ['Segoe UI Variable Text', 'Segoe UI', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['Cascadia Mono', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
}