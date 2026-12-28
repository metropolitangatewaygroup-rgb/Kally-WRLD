# Kally Wrld Design System

## Visual language

Monochrome is the foundation: black, white, charcoal surfaces, hairline borders, and restrained muted text. Red identifies primary actions and destructive states; green means completed, paid, verified, or live; amber means waiting, warning, or review. Avoid gradients and decorative color. The supplied Kally and Manilla assets are used without modification.

Dark is the default. The theme control switches to light mode and remembers the choice in this browser. Inter is used for interface copy, Space Grotesk for display headings, and Geist Mono for money and identifiers. Money uses tabular numerals and integer minor-unit values.

## Tokens

| Token | Dark | Light | Use |
|---|---|---|---|
| Background | `#000000` | `#FFFFFF` | Page canvas |
| Surface | `#0A0A0A` | `#F7F7F7` | Panels |
| Surface 2 | `#111111` | `#EEEEEE` | Inputs, nested surfaces |
| Border | `#1F1F1F` | `#E5E5E5` | Hairline separation |
| Muted | `#8A8A8A` | `#666666` | Secondary text |
| Foreground | `#FFFFFF` | `#0A0A0A` | Primary text |
| Red | `#E5231E` | `#E5231E` | Primary/destructive |
| Green | `#16A34A` | `#16A34A` | Positive status |
| Amber | `#F59E0B` | `#F59E0B` | Pending/warning |

## Shared UI patterns

- **AppShell:** desktop sidebar, topbar role switcher, mobile bottom navigation.
- **PageHeader:** eyebrow, title, explanatory copy, primary action.
- **StatCard / DataTable:** metric summaries and dense records; tables stack into rows on narrow screens.
- **StatusBadge:** always includes a visible label and dot: draft (muted), in review/needs changes/distributing/pending (amber), approved (white outline), live/paid/accepted/verified (green), rejected/failed/takedown (red).
- **Stepper / FileDropzone / AudioPlayer:** release wizard progress and simulated uploads with file checks.
- **Timeline / EmptyState / ErrorState / Skeleton:** event history and explicit loading, empty, and recoverable error feedback.
- **ConfirmDialog:** destructive operations require confirmation and use the red semantic action.
- **MoneyText / CopyButton:** tabular money and clipboard actions with visible feedback.

## Accessibility and layout

The interface supports 360px widths, keyboard focus indicators, labeled controls, readable contrast, reduced motion, and responsive navigation. Use semantic landmarks and real button/link elements. Status is never conveyed by color alone. Dates and times are displayed in the Africa/Lagos timezone where shown.
