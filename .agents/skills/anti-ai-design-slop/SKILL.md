---
name: anti-ai-design-slop
description: Use when designing, implementing, or reviewing terminal UI screens and interactions for signs of generic AI-generated design.
metadata:
  version: "1.0.0"
---

# Anti AI design slop

These are checkable rules that tell a purposefully designed product UI apart from default model
output, adapted to Hester Mindr's TypeScript and OpenTUI terminal interface.

- **P0:** fix before the option is shown.
- **P1:** should fix.
- **P2:** nice to fix.
- **Principles** (§4) apply to every option.

Existing `src/ui/` patterns come first. Inspect the relevant screen and shared UI helpers before
proposing changes; report conflicts rather than inventing a web design system.

## 1. P0: the seven cardinal sins

1. **The default AI accent.** Avoid arbitrary indigo or violet decoration. Follow existing terminal color and status conventions.
2. **Decorative gradients or glows.** Prefer readable terminal surfaces and clear text hierarchy.
3. **Emoji as icons** (✨ 🚀 🎯 ⚡ 🔥 💡) in headings, buttons, list items, menus, tiles or empty states.
   - Prefer existing text labels and terminal-safe symbols; do not rely on emoji width or color.
4. **Web typography assumptions.** The terminal controls the font; build hierarchy with spacing, text and supported terminal styles.
5. **Decorative boxed tiles.** Do not surround every item with borders or add colored accent rules without a functional purpose.
6. **Invented metrics:** "10× faster", "99.9% uptime", "+38% vs. average".
   - Every figure comes from a real source (name it), or it is a labelled placeholder.
   - A caption describes its own number and names its denominator.
7. **Filler copy:** lorem ipsum, "Feature one / two / three", "placeholder text", "sample content", "John Doe", "Acme".
   - An empty area is a composition problem.
   - Use the existing empty-state patterns and the real next step, never invented words.

## 2. P1: soft tells

- **A template skeleton, unchanged.**
  - For product UI that means a hero, then a row of KPI tiles, then a chart, then a table; or a title, a subtitle and a 3-card grid.
  - Start from the user's job instead. What does the person need to see first?
- **Excessive color and borders.** Reuse existing styles; reserve emphasis for selection, status and important actions.
- **Competing primary actions.** Make the next action obvious and keep shortcut hints consistent.
- **Everything centred or boxed.** Align related content and use whitespace before adding borders.
- **Generic microcopy:** "Get started", "Submit", "Welcome back!", "Powerful insights", "Unlock…", or mixing languages in the same screen.
  - Use the verb of the job: "Duplicate and edit", "Set priority".
  - Reuse existing domain wording for things that already have a name.

## 3. P2: polish tells

- **Decorative backgrounds:** blobs, waves, dot grids, glass panels, tinted glows under cards.
- **Perfect symmetry with no tension.** Alternate density (one tight section, one with air) so the important part reads first.
- **Motion that decorates:** bouncing, looping, parallax. Motion only shows a change: a changed value highlights once, and a live state pulses.

## 4. Principles

- **Terminal cells.** Measure width and spacing in columns and rows, not pixels. Check narrow and short terminal sizes, clipping, wrapping and scrolling.
- **Proximity.** Keep related text closer together than separate groups. Group with space before borders.
- **Alignment.**
  - One left edge per column.
  - Text aligns left.
  - Align numeric columns consistently and reuse existing formatting helpers.
- **Hierarchy.**
  - One thing reads first in each view.
  - Build hierarchy with labels, spacing and supported text styles before color.
- **Keyboard and focus.** Make focus and selection visible, expose relevant key hints, and verify navigation, activation and dismissal without a mouse.
- **Contrast.**
  - Keep text and focus states legible against terminal backgrounds. Do not convey status or selection by color alone; account for terminal color capabilities.

## 5. Soul: about 80% proven patterns, 20% product

The distinctive 20% lives in:

- **Voice and microcopy:** consistent with the product's domain vocabulary.
- **One remembered micro-interaction from the system:** e.g., a value that just changed highlights once.
- **A detail only someone who used the app would add:** an accurate shortcut hint, a task status, or contextual empty-state guidance.

The test: someone outside the project sees a screenshot and can tell it belongs to this product. If not, it is a template.

## 6. Output

Run it once per option, in this shape:

```markdown
Slop check: <option>
P0: none | <rule · where · fix>
P1: none | <rule · where · fix>
P2: none | <rule · where · fix>
Principles: terminal sizing <ok | where it breaks> · proximity <…> · alignment <…> · hierarchy <…> · keyboard/focus <…> · contrast <…>
Existing UI conflicts: none | <rule · pattern · proposed change>
```

An option with an open P0 is not shown to the user: fix it, then run the check again.

---

Adapted from OpenDesign's
[`craft/anti-ai-slop.md`](https://github.com/nexu-io/open-design/blob/main/craft/anti-ai-slop.md)
(commit `f1a0b60`, [Apache License 2.0](https://github.com/nexu-io/open-design/blob/main/LICENSE)), which is
itself adapted from [refero_skill](https://github.com/referodesign/refero_skill) (MIT).
