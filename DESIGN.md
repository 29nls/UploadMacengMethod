# UploadMacengMethod design direction

## Design Read

Reading this as: compact browser-extension upload utility for mobile TikTok Studio users, in a Spotify-inspired dark surface language, dial ENERGY 1 / RHYTHM 1 / MOTION 1.

The Spotify Web Player page was measured live (computed styles in the browser) as a reference, not copied. Its useful cues are the near-black canvas, two neutral surface levels, one green accent, bold sentence-case type, and large touch targets. The product keeps its own identity: the faststart M monogram, the upload progress chips, the analysis panel, and the upload card as the single focal point.

## Dials

- ENERGY 1: a calm utility screen where the primary action is obvious at first glance.
- RHYTHM 1: consistent settings rows and card sections because the content is a workflow, not a marketing page.
- MOTION 1: interaction feedback only. No autoplay loops; all motion stops under `prefers-reduced-motion: reduce`.

## Palette

| Token | Value | Reason |
|---|---|---|
| `--bg` | `#000000` | Near-black canvas measured from Spotify; keeps the compact window quiet. |
| `--surface` | `#121212` | First neutral panel level from Spotify; groups cards without shadows. |
| `--surface-2` | `#1f1f1f` | Second neutral panel level from Spotify; separates buttons and active rows. |
| `--text` | `#ffffff` | Primary text; 21:1 on the near-black canvas. |
| `--muted` | `#b3b3b3` | Secondary text from Spotify; 10.02:1 on background and 8.93:1 on surface. |
| `--line` | `#333333` | Non-interactive dividers and card edges. |
| `--control-line` | `#6b6b6b` | Interactive control edge; 3.52:1 on `#121212` and 3.09:1 on `#1f1f1f`. |
| `--accent` | `#1ed760` | Single brand accent measured from Spotify; 10.94:1 against black. |
| `--on-accent` | `#000000` | Text on green accent; 10.94:1. |
| `--danger` | `#ff8a8a` | Semantic failure text only; 7.26:1 on `#1f1f1f`. |
| `--warn` | `#ffd166` | Semantic warning label only; 11.43:1 on `#1f1f1f`. |

Danger and warning colors are semantic status labels, not decorative brand colors. The active brand palette is neutral surfaces plus one green accent.

## Typography and spacing

- System UI stack, because the extension is local and must not fetch a font.
- Body 14px, controls 12 to 13px, section headings 12px bold in sentence case, brand title 15px bold without wide tracking. Spotify uses 14/16/24px with weight 700; the compact utility keeps the same hierarchy at a smaller scale.
- 8px base spacing scale; cards use 14 to 18px padding; sections use 20 to 24px gaps.
- No uppercase labels with wide letter spacing. Brand name is the only uppercase display text.

## Shape, elevation, and motion

- Radius: 10px for controls, 12px for cards, pill only for switches and status chips.
- Elevation: flat surfaces with a 1px edge. Only the temporary toast uses a shadow, because it floats above the page.
- Motion: 150ms color and opacity transitions only. No glow, no gradient, no looping video. `prefers-reduced-motion` disables transitions.
- Iconography: two functional icons inherited from the existing UI, settings gear and external link. The play glyph marks the launch action.
- Brand mark: a bold black M monogram on the green tile, drawn as one rounded stroke. The two peaks point forward (faststart/upload) and the single glyph stays legible at 26px; it replaces the former diamond outline.

## Layout and decisions

- Popup width fits 380px and shrinks to the viewport; top bar wraps before it can overflow at 320px.
- Touch targets are at least 44 by 44px, matching the 48px target measured on Spotify and the antislop mobile rule.
- Settings rows wrap their trailing control when the text column needs the width.
- Focus uses a 2px white outline with a 2px offset on the dark canvas.
- The upload card uses the same dark tokens inside the TikTok Studio page, so it reads as one product.
- Short one-line reasons for the main choices are in this file so the implementation can be reviewed without guessing.
