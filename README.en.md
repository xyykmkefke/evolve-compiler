# evolve-compiler

<p align="center">
  <img src="docs/assets/readme-hero.svg" alt="Light-themed rounded card evolution animation generated from real git milestone data" width="680">
</p>

**Turn before/after diffs of tables or data into ~25 KB single-file animations** — drop them straight into a README, PR or slide. No screen recording, no plugins, zero third-party runtime dependencies.

**[▶ Live demos — click and watch](https://xyykmkefke.github.io/evolve-compiler/)** · [npm](https://www.npmjs.com/package/evolve-compiler) · [中文 README](README.md)

[![ci](https://github.com/xyykmkefke/evolve-compiler/actions/workflows/ci.yml/badge.svg)](https://github.com/xyykmkefke/evolve-compiler/actions/workflows/ci.yml)
[![releases](https://img.shields.io/github/v/release/xyykmkefke/evolve-compiler?include_prereleases&label=release)](https://github.com/xyykmkefke/evolve-compiler/releases)
[![npm](https://img.shields.io/npm/v/evolve-compiler?label=npm)](https://www.npmjs.com/package/evolve-compiler)

## Run it in 30 seconds

Requires Node ≥ 18 and Python 3 (standard library only). No need to clone this repo:

```bash
npx evolve-compiler@1.5.0 init work
npx evolve-compiler@1.5.0 build work/my-first.json work/out --animated-svg
# -> work/out/my-first.html (opens anywhere) + static SVG + SMIL animated SVG
```

A text diff tells you *what* changed; an animation shows *how it changed* — which cell moved focus, which row faded out, which row is new, while unchanged rows dim to 0.35. A thin Adapter turns your domain data (table regression, memory heap, protocol trace, attribution report…) into the Keyed Frame Sequence IR; the compiler itself knows no domain. Schema v1.5 adds rounded corners (`r`), text alignment (`align`) and canvas background (`bg`) alongside color interpolation, parent hierarchy, links and arbitrary rect sizes.

**Status: v1.5.0 · all planned milestones complete (119/119 tests, real-browser verification, CI green on both OSes; MP4 is a conditional promise) · schema v1.5 · local-first · zero third-party runtime dependencies · [published on npm](https://www.npmjs.com/package/evolve-compiler)**

> The main documentation (README.md, STATUS.md, docs/*) is in Chinese. This file, [llms.txt](llms.txt) and
> [.agents/skills/evolve-compiler/SKILL.md](.agents/skills/evolve-compiler/SKILL.md) are the English entry points.

---

## In one sentence

Feed a **Keyed Frame Sequence (IR)** into the deterministic frame kernel `renderFrame(ir, t) → FrameDesc`, then let thin emitters produce a single-file HTML (M0–M2) → SVG / GIF (M3) → MP4 (M4, conditional).

- **The tool knows no domain**: it does not parse code, tables or memory.
- **Specificity comes from the Adapter**: code / table / memory / protocol each produce JSON conforming to the `src/ir` schema.
- **Artifacts are embeddable, steppable, replayable, zero-dependency**: open and play, closed Shadow DOM isolation, target `<30 KB`.

## Why it exists

"Show how something changed from A to B" is the most compelling form of technical demo, but existing tools are either locked to the code/git domain (Shiki Magic Move, gitlogue, diffreel, Snappify) or heavy render/editor stacks (Lottie tooling, Remotion, Manim, Motion Canvas). The **unfilled narrow intersection** is "domain-agnostic IR + Adapter SDK + zero-install single-file interactive HTML" — no head-on competition with the leaders of that lane; the differentiation is tables / memory / protocol / config, domains that still lack a polished replay tool (see `docs/research/技术基线.md` and `无盲区尽调.md`).

This repository only does that one layer: the generic compiler. Adapters live in their content repos; artifacts are generated output, not repos.

## Boundaries (single responsibility)

| Does | Does not |
| --- | --- |
| Define and validate the IR schema | Parse a specific language / format |
| Deterministic frame kernel `renderFrame(ir, t)` | Bundled business sample data |
| keyed alignment interpolation / focus dimming / timeline replay | Online editor, accounts, template library |
| Multi-backend export (HTML first) | Hosting, CI pipeline service |

## Architecture

```
content repo + thin Adapter ──IR──▶ [ ir/ → core/ → exporters/ ] ──▶ artifacts
                                           │
                                        player/ (embedded runtime)
```

- `src/ir` — Keyed Frame Sequence schema (v1.4) and validator (the only contract)
- `src/core` — `renderFrame(ir, t) → FrameDesc` pure frame kernel + keyed interpolation / focus (never paints pixels)
- `src/exporters` — thin emitters `paintCanvas` / `paintSVG`, both consume the same `FrameDesc`
- `src/player` — the embeddable runtime (inlined into the HTML artifact; only carries the IR data)

## Quick start

```bash
python scripts/check-ir.py examples/hello-world.json          # IR validation (v1.4, compatible with v1.1/v1.2/v1.3)
node scripts/build.js examples/handover.json examples/out --animated-svg  # HTML + static SVG + SMIL animated SVG
python scripts/check-artifact.py examples/out/handover.html
python -m unittest discover -s tests -v                       # full M0–M4 test suite (112 tests)
```

Install as a CLI (needs Node ≥ 18 and Python 3, stdlib only; `npm pack --dry-run` = 16 files, size measured by `npm run pack-check`):

```bash
npx evolve-compiler@1.4.5 build examples/hello-world.json out --animated-svg  # run straight from npm
npm install -g evolve-compiler                         # or install globally
evolve-compiler build examples/hello-world.json out --animated-svg
evolve-compiler check examples/hello-world.json
evolve-compiler init my-work                           # write a minimal my-first.json template
evolve-compiler frames examples/hello-world.json --at 0,500,1000 --json   # frame feed-back: FrameDesc → JSON
npm run pack-check                                     # package check: whitelist / size / zero deps
```

Entry points for humans and AI agents: [llms.txt](llms.txt) (one-page index: where the schema is, commands and exit codes, limits) ·
[.agents/skills/evolve-compiler/SKILL.md](.agents/skills/evolve-compiler/SKILL.md) (skill-style step-by-step guide) ·
[README.md](README.md) (Chinese, full).

### Write your first animation (5 minutes)

Save this as `my-first.json` — a box grows from 20px to 80px and its color goes blue → green, while the caption moves right and changes text:

```json
{
  "v": 1, "w": 480, "h": 220, "fps": 30, "dur": 1200,
  "ease": [{ "id": "eio", "type": "cubic-bezier", "args": [0.42, 0, 0.58, 1] }],
  "styles": [
    { "id": "box", "fill": "#1f6feb", "fontFamily": "monospace", "fontSize": 14 },
    { "id": "cap", "fill": "#e6e6e6", "fontFamily": "monospace", "fontSize": 14 }
  ],
  "units": [
    { "id": "u_box", "kind": "rect" },
    { "id": "u_cap", "kind": "text" }
  ],
  "keys": [
    { "id": "u_box", "t": 0,    "x": 60,  "y": 100, "w": 20, "h": 20, "a": 1, "s": 1, "fill": "#1f6feb", "st": "box", "e": "eio" },
    { "id": "u_box", "t": 1200, "x": 360, "y": 100, "w": 80, "h": 20, "a": 1, "s": 1, "fill": "#3fb950" },
    { "id": "u_cap", "t": 0,    "x": 60,  "y": 140, "a": 1, "s": 1, "st": "cap", "text": "start", "e": "eio" },
    { "id": "u_cap", "t": 1200, "x": 360, "y": 140, "a": 1, "s": 1, "st": "cap", "text": "done" }
  ]
}
```

```bash
npx evolve-compiler@1.4.5 build my-first.json out --animated-svg
# -> out/my-first.html (single file, double-click to play) · my-first.svg (t=0 static frame) · my-first.anim.svg (SMIL animated SVG)
```

Reading it: `units` declares stable identities (`rect` / `text` / `link`); `keys` are sparse keyframes per id (`t` in ms, strictly increasing per id; a missing property inherits from the previous keyframe); `styles` is the shared style table and `ease` the shared easing table; `w`/`h` and `fill`/`stroke` must be declared on the key to take part in interpolation. All fields and semantics: [src/ir/schema.md](src/ir/schema.md); more real samples: `examples/`.

### As a GitHub Action (T3.2)

The repo ships a composite Action `.github/actions/evolve-build`: input an IR, output artifacts, exit code in three states **pass(0) / warn(1) / block(2)**:

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: "20" }
- uses: actions/setup-python@v5
  with: { python-version: "3.11" }
- id: build
  continue-on-error: true          # warn(1)/block(2) do not stop the job so you can branch on status
  uses: xyykmkefke/evolve-compiler/.github/actions/evolve-build@v1.4.5
  with:
    ir: examples/hello-world.json
    out: dist
    tier: toy                       # or stress
    animated-svg: "true"
- name: branch on status
  shell: bash
  run: |
    case "${{ steps.build.outputs.status }}" in
      pass)  echo "ok: ${{ steps.build.outputs.html }}" ;;
      warn)  echo "::warning::artifact generated but over budget: ${{ steps.build.outputs.html }}" ;;
      block) echo "::error::IR invalid, nothing written"; exit 2 ;;
    esac
```

- **pass(0)**: IR valid, artifacts generated and within the size + isolation gates
- **warn(1)**: IR valid, artifacts generated, but over the size budget (usable, over limit)
- **block(2)**: IR invalid or build failed, nothing written

Outputs: `status`, `exit-code`, `html`, `static-svg`, `animated-svg`. The `action-smoke` job in `ci.yml` exercises all three states on every push.

### Demos

`examples/out/va-attribution.html` compiles a real visual-diff attribution report (visual-assert v1.0.0-rc.1: 9 regions / 3 attribution classes / verdict pass) into a 3.2 s evolution animation: differences appear gray first, then settle class by class (aa → font → drift), focus migrates, and the verdict lands at the end.
Three domain Adapters (all zero changes to core): memory heap snapshot (`examples/out/memory-heap.html`), protocol trace (`examples/out/protocol-trace.html`), table regression (`examples/out/table-regression.html`). Rules in `docs/adapter-memory.md`, `docs/adapter-protocol.md`, `docs/adapter-table.md`.

`examples/out/color-transition.html` shows v1.4 **key-level color interpolation** (ADR-0008): `fill`/`stroke` interpolate linearly in sRGB between adjacent keyframes (active blue `#1f6feb` → warn orange `#d29922` → healthy green `#3fb950`); old IRs without the field stay on discrete style colors, frame-by-frame compatible with v1.3.

Real-browser acceptance: `node scripts/browser-verify.mjs` (finds Edge/Chrome automatically, zero npm deps) — evidence in [docs/browser-verification.md](docs/browser-verification.md); scale and performance limits in [docs/scale-and-performance.md](docs/scale-and-performance.md); testing policy in [docs/test-policy.md](docs/test-policy.md).

Index of all samples: [examples/out/index.html](examples/out/index.html) (generated by `node scripts/build-index.mjs`; size / frame-time measurements in [docs/analyze.md](docs/analyze.md)).

Adapter contract: `docs/adapter-contract.md` (tutorial: `docs/adapter-hello-world.md`, corpus submission: `docs/adapter-submit.md`, conformance: `node scripts/adapter-conformance.mjs <ir.json>`); GIF / video conditional verdicts: `docs/decisions/0005-gif-backend.md`, `0006-video-export.md`; browser-side video export demo: `examples/m4-export-demo.html`. **To hand a video to an editor (CapCut / DaVinci / Premiere), use the WebCodecs + mediabunny path** (measured end-to-end in 必剪 3.3.9: import → preview → timeline → export, see T0.2 §8.1) — it produces a standard non-fragmented MP4 (`moov` first), while the `recordVideo` path produces fMP4 (with `moof`). To check a file: `node scripts/verify-decode-ffmpeg.mjs --file <mp4> --import-ready`; details and fallback (FFmpeg `-c copy -movflags +faststart`, zero re-encode) in `docs/research/T0.2-视频实测.md` §8.

## Development workflow

See [CONTRIBUTING.md](./CONTRIBUTING.md). Architecture decisions in `docs/decisions/`, milestones in `docs/M0-验证.md` … `M4-验证.md` and [STATUS.md](./STATUS.md).

## Prior art & research

Four independent research passes (open-source projects / papers / technical feasibility / ecosystem position) in `docs/research/技术基线.md`; the adversarial review that found 5 fatal premise errors, 6 mis-citations and corrected the ecosystem verdict is in `docs/research/无盲区尽调.md`.

Peer-learning notes (diffreel / gitlogue / popkorn / shiki-magic-move … 11 projects, verified 2026-12-25) in `docs/research/同行学习.md`: 5 lessons learned, 3 things deliberately not copied; all 3 candidates landed (DPR-aware canvas `scripts/verify-dpr.mjs`, Adapter-side `stepPlan`, external-corpus regression `tests/test_external_corpus.py`).

## License

MIT