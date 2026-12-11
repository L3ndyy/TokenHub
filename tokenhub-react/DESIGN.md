# TokenHub — DESIGN.md

Direction: **machined control panel**. The app is a physical instrument you happen to own: graphite
plates, inset wells, real switches, one purple indicator light. Depth is functional — the surface
tells you what is pressable, what is a container, and what is an input.

## 1. Materials

Three materials, three jobs. Never mix them on one surface.

| Token | Job | Recipe |
| --- | --- | --- |
| `--mat-rail` | structural: sidebar, title bar | dark plate, `linear-gradient(180deg, #1b2029, #14181f)`, 1px top highlight `rgba(255,255,255,.05)`, hairline right border |
| `--mat-panel` | container: cards, sheets | `linear-gradient(180deg, rgba(255,255,255,.035), rgba(255,255,255,0) 40%)` over `--card`, 1px `--border`, outer shadow `--shadow-1` |
| `--mat-well` | input: fields, textareas, tracks, code | `linear-gradient(180deg, rgba(0,0,0,.35), rgba(0,0,0,.15))`, inset top shadow `inset 0 2px 4px rgba(0,0,0,.45)`, 1px inner highlight at the bottom |

Rules:
- A raised element carries a **top highlight** and a **bottom shade**. A recessed element carries an
  **inset top shadow** and a bottom highlight. This single pair is what makes a surface read as raised
  or sunk — do not use a plain 1px border for either.
- Light theme swaps the plate for aluminium: `#eef0f5` → `#e2e6ee`, highlight `rgba(255,255,255,.9)`,
  shade `rgba(16,24,40,.10)`. Same recipes, inverted values.
- Never stack a raised surface on a raised surface. A card inside a card becomes a well or a hairline
  divider instead.

## 2. The one accent

Purple (`--accent`) is an indicator light, not decoration. It appears on: the active nav item, the
primary button, a live status dot, a focused control, a selected model. Nowhere else. No gradient
text, no glow on idle elements, no second accent.

Semantic colors stay flat and small: `--ok`, `--warn`, `--danger`, `--info` as 12px dots, badges and
1px left rules — never as fills of large areas.

## 3. Controls behave physically

- **Press on pointer-down**, not on release: `translateY(1px)` + inset shadow + 2% scale, `90ms`.
- Primary button: raised plate, top highlight, accent fill, inner bottom shadow. Hover lifts 1px.
- Switch: sunken 36×20 track, knob with top highlight and outer shadow, spring `bounce: 0, duration: .28`.
- Inputs/selects/textarea: `--mat-well`, focus adds a 2px accent ring at 25% opacity — no glow.
- Rows and cards: hover raises the shadow one step (`--shadow-1` → `--shadow-2`), never changes colour
  except for the selected/active row.

## 4. Motion (springs, not durations)

- Default: `type: 'spring', bounce: 0, duration: 0.3` for anything spatial; `0.18s ease-out` only for
  colour/opacity.
- Momentum interactions (drag-to-reorder, drawers) use `bounce: 0.2`.
- Every animation must start from the current on-screen value and be interruptible.
- Enter and exit along the same path; popovers scale from their trigger, not from their centre.
- Honour `prefers-reduced-motion: reduce` → cross-fade only; `prefers-reduced-transparency: reduce` →
  opaque materials, no `backdrop-filter`.

## 5. Layout & type

- 8px rhythm; card padding 16/20px; rails 1px hairlines; radius 10px controls, 14px panels, 999px pills.
- System UI font. Display 22/600 with `-0.01em` tracking; body 13–14px/1.5; labels 11–12px uppercase
  only for section headers in the rail, and only with `letter-spacing: .04em`.
- Content max width 1280px, centred; the panel fills the window, never letterboxes.
- Chrome (title bar, sidebar, toasts) is translucent (`backdrop-filter: blur(20px) saturate(160%)`)
  with a scroll-edge fade instead of a hard divider where content passes under it.

## 6. Do not

- No purple gradients across the page, no glow behind cards, no emoji in labels, no "New ✨" style
  badges (new things get a plain accent dot or a `новое` badge).
- No `127.0.0.1`, ports or raw keys anywhere in the UI.
- No skeleton shimmer over the whole screen: one row of placeholders where data is missing is enough.
- No animation without a cause: no fade-in on every card on every navigation, no looping pulses
  except the single live-status dot.
- Never leave a button that does nothing.
