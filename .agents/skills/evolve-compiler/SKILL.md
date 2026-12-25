---
name: evolve-compiler
description: Turn a "from A to B" process (code diff, table diff, heap snapshot, protocol trace) into a self-contained animation (interactive HTML + SVG) with the evolve-compiler Keyed Frame Sequence IR. Use when asked to animate a change, build an explainer animation, or produce an embeddable 30 KB artifact from JSON.
---

# evolve-compiler — write a Keyed Frame Sequence IR and compile it

The tool is a compiler: you write **one JSON file (IR, schema v1.4)**, it emits a single-file
interactive HTML (canvas in a closed Shadow DOM, zero external requests), a static SVG (t=0),
and optionally a SMIL-animated SVG. Deterministic: same IR → byte-identical artifacts.

## When to use

- "Show how X changed from A to B" and you want a **single embeddable file** (no runtime deps).
- "Let a demo walk through a diff / a heap snapshot / an HTTP trace step by step".
- Not for: video editing, image compositing (no image units), rotation, arbitrary layout engines.

## Workflow (always in this order)

```bash
npx evolve-compiler@1.4.3 init work            # writes work/my-first.json (4 keys, rect+text)
npx evolve-compiler@1.4.3 check work/my-first.json       # exit 0 = valid schema v1.4
npx evolve-compiler@1.4.3 frames work/my-first.json --at 0,600,1200   # see what each t looks like
npx evolve-compiler@1.4.3 build work/my-first.json out --animated-svg
#   -> out/my-first.html  out/my-first.svg  out/my-first.anim.svg
```

`frames --json` prints the full `FrameDesc` at each time (the same data the HTML/SVG painters
consume) — use it to check positions/opacity **before** building. That is the loop:
write → `check` → `frames` → fix → `build`.

## IR in one screen

```json
{
  "v": 1, "w": 480, "h": 220, "fps": 30, "dur": 1200,
  "ease":   [{ "id": "eio", "type": "cubic-bezier", "args": [0.42, 0, 0.58, 1] }],
  "styles": [{ "id": "box", "fill": "#1f6feb", "fontFamily": "monospace", "fontSize": 14 }],
  "units":  [{ "id": "u_box", "kind": "rect" }],
  "keys":   [
    { "id": "u_box", "t": 0,    "x": 60,  "y": 100, "w": 20, "h": 20, "fill": "#1f6feb", "st": "box", "e": "eio" },
    { "id": "u_box", "t": 1200, "x": 360, "y": 100, "w": 80, "h": 20, "fill": "#3fb950" }
  ]
}
```

- `units[]`: stable `id` + `kind`: `text` | `rect` | `link`. Optional `parent` (nesting), `z`.
- `keys[]`: sparse keyframes per `id`; `t` in **ms**, strictly increasing per id.
  - Continuous and interpolated: `x y a s` + (`w h` on rect) + (`fill stroke`, v1.4 sRGB).
  - Discrete (step): `st` (style id), `text`, `focus` (true = keep; false = dim to 0.35), `z`.
  - Missing property = inherit from previous key of the same id; first/last extend.
  - `e` = ease id; `hold: true` = step everything until next key.
- Animate **entry/exit** with `a: 0 -> 1` / `1 -> 0`; **spotlight** with `focus`; never fake dimming with `a`.
- `link` keys: only `a focus z st e hold`; endpoints are declared on the unit (`from`/`to`/`fromAnchor`/`toAnchor`/`arrow`), not on keys. No `x/y/s/text`.
- v1.3 `w/h` only on `rect` keys; v1.4 `fill`/`stroke` only `#RGB` / `#RRGGBB` (no alpha, no 8-digit).

Full spec: https://github.com/xyykmkefke/evolve-compiler/blob/master/src/ir/schema.md

## Hard limits (measured — stay inside)

- **Budget**: HTML ≤ 30720 B raw and ≤ 9216 B gzip per file at `toy` tier (larger: `stress` =
  122880 / 30720). Layout padding is free-ish; extra text is not. ~2000 keys is the practical cap.
- Canvas is `w x h` px (IR coordinates = px). Text width is approximated; keep lines short.
- Keep `dur` = last `t`; `fps` only matters for video export.

## Self-check before saying "done"

1. `check <ir.json>` exits 0.
2. `build` exits 0, prints `built <name>.html N bytes` — and `python scripts/check-artifact.py out/<name>.html --tier toy` says `产物门禁通过` (or use the repo scripts).
3. `frames <ir.json> --at <t0>,<t1>,<t2>` shows the intended states (removed row invisible, changed row
   focus=true, dimmed rows a≈0.35).
4. Artifacts are regenerated from the IR — never hand-edit `out/*.html`.

## Repo helpers (outside the npm package, for Adapter authors)

- `src/adapter/kit.js` — `stableKeys(before, after, keyOf)`, `gridLayout({...})`, `handover({...})`, `stepPlan({steps, hold, transition, start})`
- `docs/adapter-contract.md` — the three-repo boundary (compiler / content repo / generated artifacts)
- `docs/adapter-hello-world.md` — a 20-line hello-world adapter
- `examples/*.json` — real IR samples (visual-assert, memory heap, protocol trace, table regression, color transition)