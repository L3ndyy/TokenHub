# TokenHub — DESIGN.md

Direction: **machined graphite instrument panel**. The app is a physical instrument you happen to
own: graphite plates, inset wells, real switches, engraved legends, one purple indicator light.
Depth is functional — the surface tells you what is pressable, what is a container, what is an input.

- Product: a local routing console that keeps a pool of API keys alive for OpenCode, for one technical user on their own PC.
- Character: precise, quiet, a little industrial.
- World: a night-shift network rack — machined graphite, silk-screened legends, LEDs.
- Moments: the token chart (the one rich, colourful thing) and the row of pool LEDs.
- Signature: engraved legends (lit edge under the glyphs) + a knurled brand strip + a 3px LED on live things.

## 1. Materials

Three materials, three jobs. Never mix them on one surface.

| Token | Job | Recipe |
| --- | --- | --- |
| `--rail-bg` (`.rail`) | structural: sidebar, title bar | graphite plate, vertical tone shift inside one neutral |
| `.plate` | container: cards, popovers | top highlight gradient over `--card`, 1px `--border`, `--raise-shadow` (inset lit edge + one soft neutral drop) |
| `.well` | input: fields, textareas, tracks, chart wells | darker fill, `inset 0 2px 5px rgba(0,0,0,.55)`, bottom inner highlight |

- Raised = top highlight + bottom shade. Sunken = inset top shadow + bottom highlight.
- Only interactive surfaces change on hover (`.plate-hover`). Containers never move.
- Light theme is aluminium: same recipes, inverted values.

## 2. Colour

One neutral ramp (graphite), three text roles (`--text`, `--text-2`, `--muted`), one accent.
The accent marks only: the primary action, the selected item, the focus ring, the one figure that
matters. No hue gradients, no glows, no coloured shadows, no coloured icon sets.
Semantic green/red appear only on real state, as a text colour plus an `.led` dot — never as fills.

## 3. Controls

- Press on pointer-down: 1px sink (`.press`), 90ms. Feedback starts at press, not release.
- Primary button: solid accent, one inset highlight, no gradient, no coloured shadow.
- Switch: sunken track (`.well`), knob with `.knob` (lit top, cast shadow), 200ms transform.
- Inputs: `.well`; focus adds a 2px accent ring at low opacity, never a glow.
- Selected row: `.row-active` — one surface step, a 2px accent bar, a hairline.

## 4. Type

System UI family, two weights (400/500, 600 rare). Sentence case everywhere except silk-screened
instrument legends (`.engrave uppercase`, 10.5px, 0.06em tracking) used only for the sidebar's
section headings. Numbers are `mono tabular-nums`, one format per screen.

## 5. Motion

- One curve (`--ease-out`), two durations: 120–150ms feedback, 200–240ms entry.
- Never `transition-all`; name the properties. Never animate width/height/top/left.
- One entrance per screen (the view fades in once). No per-item staggers, no `hover:scale`, no
  looping pulses except the single live-status LED.
- Springs only for momentum (drag-to-reorder in «Резервные ключи»): `bounce: 0.2`.
- Honour `prefers-reduced-motion` (cross-fade only) and `prefers-reduced-transparency` (opaque).

## 6. Layout

4px rhythm; sidebar rows 34px with 18px icons in one column; cards 12px radius, panels 14–20px,
controls 8px; content capped at 1280px and centred; the shell fills the window.
Chrome is translucent (`--chrome-bg`, no backdrop filter) with hairlines between regions.

## 7. Do not

- No gradient text, glossy blobs, coloured glows, gradient tiles (the logo mark is flat accent).
- No emoji in labels, no `New ✨` badges — new things get a quiet dot or mono text.
- No `127.0.0.1`, ports or raw keys anywhere in the UI (`safeEndpoint()` masks addresses).
- No skeleton shimmer over the whole screen; one row of placeholders where data is missing.
- No dead buttons.

## 8. Web app, site and admin panel

`apps/panel` reuses the same material system as the desktop app: graphite plates, inset
wells, one neutral ramp, a single purple accent, and semantic colours only for real state.
Tokens live in `apps/panel/app/globals.css` (dark default + `[data-theme="light"]`
aluminium variant); the Telegram Mini App keeps fixed dark brand tokens in
`apps/panel/app/app/app.css`.

- Shared classes: `.plate`/`.well`/`.rail`/`.press`/`.chrome`/`.led`; the same `--ease-out`
  curve and short named transitions.
- Brand mark: `apps/panel/app/components/CloudMark.jsx` everywhere (site, login, admin,
  legal pages, Telegram app).
- Icons: `lucide-react` only, one stroke weight, no emoji in labels.
- Admin shell: fixed side rail with groups «Работа / Контент / Система» and counters; on
  mobile it becomes a horizontal scrolling strip with no page overflow.
- Key issuing: pick an account, then a checkbox grid of storage keys; expired or unavailable
  keys are disabled, and the submit button shows the selected count.
- Key cells: compact `Eye/EyeOff` and `Copy/Check` icon buttons; secrets stay masked by
  default.
- Landing: hero shows a CSS mock of the desktop window; plans are cards with price, ₽/month
  and savings badge; the 10 000 ₽ single-payment limit is stated next to the plans.
- Check both themes and 390px mobile width after UI changes; no horizontal scroll.

## 9. Sources

- `unslop` (Damir Sokolovsky, CC BY 4.0) — the audit and the pass order used for this redesign.
- `emilkowalski/skills` (`apple-design`, `animate`, `emil-design-eng`, MIT) — motion, materials, press feedback.
- `awesome-design-md` → `design-md/nintendo-2001/DESIGN.md` (MIT) — beveled metal plates, rationed warm
  signal colour, silk-screened legends, sharp-over-round corners. Used as a principle reference, not a skin.
- `docs/design/preview.html` — the earlier mock of all eight screens, kept for history.
