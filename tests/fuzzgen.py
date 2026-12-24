#!/usr/bin/env python3
"""随机化 IR 生成器 / 单点破坏器（schema v1.3）。

两部分：
  * ``gen_valid(rng, opts)``    —— 生成一份**必然合法**的 IR（可直接过 check-ir.py）；
  * ``mutate_invalid(rng, ir)`` —— 在合法 IR 上做**单点破坏**，返回 ``(bad_ir, reason)``。

设计原则：
  * 只用 Python 标准库，零第三方依赖；
  * 随机源完全由传入的 ``random.Random`` 决定，同一 seed 可复现；
  * 合法侧「必然合法」由构造保证，并用 check-ir 的 ``check()`` 复核；
  * 非法侧「必然非法」由构造 + ``check()`` 非空断言共同保证，无法保证则换一类。

命令行：
  python tests/fuzzgen.py                 # 自检（内部生成 + check 复核）
  python tests/fuzzgen.py --seed 20261225 --count 5 --outdir /tmp/fz
                                          # 生成可读合法样例并逐份过 check-ir.py
"""
from __future__ import annotations

import argparse
import copy
import importlib.util
import json
import random
import subprocess
import sys
from pathlib import Path

KINDS = ("text", "rect", "link")
ANCHORS = ("center", "top", "bottom", "left", "right")
EASE_TYPES = ("cubic-bezier", "linear", "step")
TEXT_SAMPLES = (
    "let x = 1;", "fn main()", "hello", "", "λ", "a -> b", "const y = 42",
    "/* note */", "   ", "中文文本", "x++", "return;",
)

_HERE = Path(__file__).resolve().parent
_ROOT = _HERE.parent
_CHECKER = _ROOT / "scripts" / "check-ir.py"


def _load_checker():
    """以文件路径加载 check-ir.py 的 check()，用于生成期复核（缺失则返回 None）。"""
    try:
        spec = importlib.util.spec_from_file_location("_evolve_check_ir", str(_CHECKER))
        if spec is None or spec.loader is None:
            return None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod.check
    except Exception:
        return None


_CHECK = _load_checker()


# --------------------------------------------------------------------------- #
# 合法生成
# --------------------------------------------------------------------------- #
def _hex_color(rng):
    return "#%02x%02x%02x" % (rng.randint(0, 255), rng.randint(0, 255), rng.randint(0, 255))


def _gen_styles(rng, n):
    styles = []
    for i in range(n):
        s = {"id": f"s{i}", "fill": _hex_color(rng)}
        if rng.random() < 0.4:
            s["fontFamily"] = rng.choice(["monospace", "sans-serif", "serif"])
        if rng.random() < 0.4:
            s["fontSize"] = rng.randint(8, 48)
        if rng.random() < 0.3:
            s["stroke"] = _hex_color(rng)
        if rng.random() < 0.3:
            s["strokeWidth"] = rng.randint(0, 4)
        styles.append(s)
    return styles


def _gen_ease(rng, n):
    out = []
    for i in range(n):
        e = {"id": f"e{i}", "type": rng.choice(EASE_TYPES)}
        if e["type"] == "cubic-bezier":
            e["args"] = [
                round(rng.uniform(0, 1), 3),
                round(rng.uniform(-1, 2), 3),
                round(rng.uniform(0, 1), 3),
                round(rng.uniform(-1, 2), 3),
            ]
        out.append(e)
    return out


def _decide_kinds(rng, opts):
    """决定每个 unit 的 kind。显式 ``opts['kinds']`` 优先，否则按取值范围随机。"""
    if "kinds" in opts:
        kinds = [k for k in opts["kinds"]]
        for k in kinds:
            if k not in KINDS:
                raise ValueError(f"非法 kind: {k}")
        return kinds[:160]

    lo = int(opts.get("min_units", 0))
    hi = int(opts.get("max_units", 40))
    n = rng.randint(lo, hi)
    if n <= 0:
        return []
    max_links = min(int(opts.get("max_links", 8)), n - 1)
    min_links = int(opts.get("min_links", 0))
    if max_links < 0:
        max_links = 0
    if max_links > 0:
        n_links = rng.randint(min(min_links, max_links), max_links)
    else:
        n_links = 0
    n_non = n - n_links

    non = []
    if n_non >= 2:
        non = ["text", "rect"] + [rng.choice(("text", "rect")) for _ in range(n_non - 2)]
        rng.shuffle(non)
    elif n_non == 1:
        non = [rng.choice(("text", "rect"))]

    kinds = ["link"] * n_links + non
    rng.shuffle(kinds)
    return kinds


def _times(rng, n, dur):
    """n 个严格递增、落在 [0, dur] 的时间戳。"""
    if n <= 0:
        return []
    span = int(dur) + 1  # 含两端
    if span >= n:
        return sorted(rng.sample(range(0, span), n))
    # 极端退化：浮点等距保证严格递增
    if n == 1:
        return [0]
    return sorted(round(i * dur / (n - 1), 3) for i in range(n))


def _make_key(rng, uid, kind, t, style_ids, ease_ids):
    k = {"id": uid, "t": t}
    if kind == "link":
        # link 的 key 只允许 a / focus / z / st / e / hold
        if rng.random() < 0.5:
            k["a"] = round(rng.random(), 3)
    else:
        if rng.random() < 0.7:
            k["x"] = round(rng.uniform(-500, 500), 3)
        if rng.random() < 0.7:
            k["y"] = round(rng.uniform(-500, 500), 3)
        if rng.random() < 0.5:
            k["a"] = round(rng.random(), 3)
        if rng.random() < 0.5:
            k["s"] = round(rng.uniform(0.1, 3), 3)

    if kind == "rect":
        if rng.random() < 0.6:
            k["w"] = round(rng.uniform(10, 300), 3)
        if rng.random() < 0.6:
            k["h"] = round(rng.uniform(10, 300), 3)
    if kind == "text" and rng.random() < 0.5:
        k["text"] = rng.choice(TEXT_SAMPLES)

    if rng.random() < 0.3:
        k["focus"] = rng.choice((True, False))
    if rng.random() < 0.3:
        k["z"] = rng.randint(-5, 20)
    if rng.random() < 0.4:
        k["st"] = rng.choice(style_ids)
    if rng.random() < 0.3:
        k["e"] = rng.choice(ease_ids)
    if rng.random() < 0.15:
        k["hold"] = rng.choice((True, False))
    return k


def gen_valid(rng, opts=None):
    """生成一份必然合法的 IR（schema v1.3）。

    opts 可选键：
      kinds / min_units / max_units / min_links / max_links /
      styles / ease / dur / keys / parent_prob
    """
    opts = opts or {}
    kinds = _decide_kinds(rng, opts)
    n = len(kinds)
    if n and all(k == "link" for k in kinds):
        kinds[0] = "text"  # 保证 link 有非 link 端点可指

    n_styles = int(opts.get("styles") or rng.randint(1, 8))
    styles = _gen_styles(rng, n_styles)
    style_ids = [s["id"] for s in styles]

    n_ease = int(opts.get("ease") or rng.randint(1, 3))
    ease = _gen_ease(rng, n_ease)
    ease_ids = [e["id"] for e in ease]

    dur = opts.get("dur")
    if dur is None:
        dur = round(rng.uniform(300, 4000), 1)
    fps = rng.randint(10, 60)
    width = rng.randint(100, 1920)
    height = rng.randint(100, 1080)

    ids = [f"u{i}" for i in range(n)]
    units = [{"id": ids[i], "kind": kinds[i]} for i in range(n)]

    # 父子层级：parent 只指向**更早索引**的非 link 单元 => 必然无环；深度上限 12
    parent_prob = float(opts.get("parent_prob", 0.4))
    depth = [0] * n
    for i in range(n):
        if kinds[i] == "link":
            continue
        cands = [j for j in range(i) if kinds[j] != "link" and depth[j] < 12]
        if cands and rng.random() < parent_prob:
            j = rng.choice(cands)
            units[i]["parent"] = ids[j]
            depth[i] = depth[j] + 1
        else:
            depth[i] = 0

    # link 端点：指向已存在的非 link 单元
    nonlink_idx = [i for i in range(n) if kinds[i] != "link"]
    for i in range(n):
        if kinds[i] != "link":
            continue
        u = units[i]
        f = rng.choice(nonlink_idx)
        t = rng.choice(nonlink_idx)
        u["from"] = ids[f]
        u["to"] = ids[t]
        if rng.random() < 0.7:
            u["fromAnchor"] = rng.choice(ANCHORS)
        if rng.random() < 0.7:
            u["toAnchor"] = rng.choice(ANCHORS)
        if rng.random() < 0.5:
            u["arrow"] = rng.choice((True, False))

    # 关键帧预算：每 unit 至少 1 个，总量落在 [n, 160]
    if n == 0:
        keys = []
    else:
        total = opts.get("keys")
        if total is None:
            total = rng.randint(n, 160)
        total = max(int(total), n)
        total = min(total, 160)
        counts = [1] * n
        for _ in range(total - n):
            counts[rng.randrange(n)] += 1
        keys = []
        for i in range(n):
            for tt in _times(rng, counts[i], dur):
                keys.append(_make_key(rng, ids[i], kinds[i], tt, style_ids, ease_ids))

    return {
        "v": 1,
        "w": width,
        "h": height,
        "fps": fps,
        "dur": dur,
        "ease": ease,
        "styles": styles,
        "units": units,
        "keys": keys,
    }


# --------------------------------------------------------------------------- #
# 单点破坏
# --------------------------------------------------------------------------- #
def _units_by_id(ir):
    return {u["id"]: u for u in ir.get("units", [])}


def _keys_of(ir, uid):
    return [k for k in ir.get("keys", []) if k.get("id") == uid]


def _mut_parent_cycle(rng, ir):
    units = ir.get("units", [])
    nonlink = {u["id"] for u in units if u.get("kind") != "link"}
    by_id = _units_by_id(ir)
    edges = [(u["id"], u["parent"]) for u in units
             if u.get("parent") and u["id"] in nonlink and u.get("parent") in by_id]
    if edges:
        child, par = rng.choice(edges)
        by_id[par]["parent"] = child
        return f"令 {par} 的 parent 指向其子孙 {child} 形成环"
    nl = sorted(nonlink)
    if len(nl) >= 2:
        a, b = nl[0], nl[1]
        by_id[a]["parent"] = b
        by_id[b]["parent"] = a
        return f"令 {a} 与 {b} 互为 parent 形成环"
    return None


def _mut_parent_to_link(rng, ir):
    units = ir.get("units", [])
    links = [u for u in units if u.get("kind") == "link"]
    if not links:
        return None
    link = rng.choice(links)
    target = next((u for u in units if u["id"] != link["id"]), None)
    if target is None:
        return None
    target["parent"] = link["id"]
    return f"令 {target['id']} 的 parent 指向 link 单元 {link['id']}"


def _mut_link_endpoint_to_link(rng, ir):
    units = ir.get("units", [])
    links = [u for u in units if u.get("kind") == "link"]
    if not links:
        return None
    link = rng.choice(links)
    others = [u["id"] for u in links if u["id"] != link["id"]]
    ref = rng.choice(others) if others else link["id"]
    link["from"] = ref
    return f"令 link {link['id']} 的 from 指向 link {ref}"


def _mut_anchor(rng, ir):
    links = [u for u in ir.get("units", []) if u.get("kind") == "link"]
    if not links:
        return None
    link = rng.choice(links)
    bad = "_not_an_anchor_"
    link["fromAnchor"] = bad
    return f"令 link {link['id']} 的 fromAnchor 取非法值 {bad}"


def _mut_rect_w_nonpositive(rng, ir):
    rects = [u for u in ir.get("units", []) if u.get("kind") == "rect"]
    if not rects:
        return None
    rect = rng.choice(rects)
    ks = _keys_of(ir, rect["id"])
    if not ks:
        return None
    k = rng.choice(ks)
    bad = rng.choice([0, -5, -0.001])
    k["w"] = bad
    return f"令 rect {rect['id']} 的 key(t={k['t']}) 的 w = {bad}（须 > 0）"


def _mut_text_w(rng, ir):
    texts = [u for u in ir.get("units", []) if u.get("kind") == "text"]
    if not texts:
        return None
    txt = rng.choice(texts)
    ks = _keys_of(ir, txt["id"])
    if not ks:
        return None
    k = rng.choice(ks)
    k["w"] = 50
    return f"令 text {txt['id']} 的 key(t={k['t']}) 带上 w（text 不应有 w/h）"


def _mut_link_key_x(rng, ir):
    links = [u for u in ir.get("units", []) if u.get("kind") == "link"]
    if not links:
        return None
    link = rng.choice(links)
    ks = _keys_of(ir, link["id"])
    if not ks:
        return None
    k = rng.choice(ks)
    k["x"] = 5
    return f"令 link {link['id']} 的 key(t={k['t']}) 带上 x（link 禁用 x/y/s）"


def _mut_t_out_of_range(rng, ir):
    keys = ir.get("keys", [])
    if not keys:
        return None
    k = rng.choice(keys)
    dur = ir.get("dur", 0)
    k["t"] = dur + 1000
    return f"令 key(id={k['id']}) 的 t = dur+1000 = {dur + 1000}（越界）"


def _mut_duplicate_id(rng, ir):
    units = ir.get("units", [])
    if len(units) < 2:
        return None
    a, b = rng.sample(range(len(units)), 2)
    units[b]["id"] = units[a]["id"]
    return f"令 unit 索引 {b} 的 id 与索引 {a} 重复（{units[a]['id']}）"


def _mut_st_missing(rng, ir):
    keys = ir.get("keys", [])
    if not keys:
        return None
    k = rng.choice(keys)
    k["st"] = "__no_such_style__"
    return f"令 key(id={k['id']}) 的 st 引用不存在的样式 __no_such_style__"


def _mut_e_missing(rng, ir):
    keys = ir.get("keys", [])
    if not keys:
        return None
    k = rng.choice(keys)
    k["e"] = "__no_such_ease__"
    return f"令 key(id={k['id']}) 的 e 引用不存在的缓动 __no_such_ease__"


def _mut_kind_invalid(rng, ir):
    units = ir.get("units", [])
    if not units:
        return None
    u = rng.choice(units)
    old = u.get("kind")
    u["kind"] = "circle"
    return f"令 unit {u['id']} 的 kind 由 {old} 变为非法的 circle"


# (类别名, 破坏函数)
MUTATORS = [
    ("parent_cycle", _mut_parent_cycle),
    ("parent_to_link", _mut_parent_to_link),
    ("link_endpoint_to_link", _mut_link_endpoint_to_link),
    ("illegal_anchor", _mut_anchor),
    ("rect_w_nonpositive", _mut_rect_w_nonpositive),
    ("text_with_w", _mut_text_w),
    ("link_key_with_x", _mut_link_key_x),
    ("t_out_of_range", _mut_t_out_of_range),
    ("duplicate_unit_id", _mut_duplicate_id),
    ("st_missing_style", _mut_st_missing),
    ("e_missing_ease", _mut_e_missing),
    ("invalid_kind", _mut_kind_invalid),
]
CATEGORIES = tuple(name for name, _ in MUTATORS)


def mutate_invalid(rng, ir):
    """对合法 IR 做单点破坏，返回 ``(bad_ir, reason)``。

    返回的 reason 以 ``<类别>: <说明>`` 开头，便于统计覆盖。
    遍历顺序随机；若某类前提不满足（无法保证必然非法）则跳过并换下一类。
    """
    base = copy.deepcopy(ir)
    order = list(range(len(MUTATORS)))
    rng.shuffle(order)
    for idx in order:
        name, fn = MUTATORS[idx]
        bad = copy.deepcopy(base)
        try:
            desc = fn(rng, bad)
        except Exception:
            continue
        if desc is None:
            continue
        if _CHECK is not None and not _CHECK(bad):
            continue  # 复核未变非法，换一类
        return bad, f"{name}: {desc}"
    raise RuntimeError("无法为该 IR 构造保证非法的变体（结构过于简单）")


# --------------------------------------------------------------------------- #
# 自检 / 命令行
# --------------------------------------------------------------------------- #
def _selfcheck():
    if _CHECK is None:
        print(f"自检失败：无法加载校验器 {_CHECKER}", file=sys.stderr)
        return 2
    rng = random.Random(20261225)
    ok = 0
    for _ in range(100):
        kinds = ["text", "rect", "link"] + [rng.choice(KINDS) for _ in range(rng.randint(0, 6))]
        ir = gen_valid(rng, {"kinds": kinds})
        errs = _CHECK(ir)
        if errs:
            print("合法侧生成却校验失败:", errs, file=sys.stderr)
            return 1
        bad, reason = mutate_invalid(rng, ir)
        if not _CHECK(bad):
            print("非法侧变体竟然合法:", reason, file=sys.stderr)
            return 1
        ok += 1
    print(f"selfcheck ok: {ok} 组合法/非法用例（校验器 {_CHECKER.name} 复核通过）")
    return 0


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if not argv:
        return _selfcheck()

    ap = argparse.ArgumentParser(description="evolve-compiler IR fuzz 样例生成器")
    ap.add_argument("--seed", type=int, default=20261225, help="随机种子（默认 20261225）")
    ap.add_argument("--count", type=int, default=5, help="生成份数")
    ap.add_argument("--outdir", default=None, help="输出目录")
    ap.add_argument("--selfcheck", action="store_true", help="运行内部自检")
    args = ap.parse_args(argv)

    if args.selfcheck:
        return _selfcheck()

    outdir = Path(args.outdir) if args.outdir else Path("fuzz-out")
    outdir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)

    rc = 0
    for i in range(args.count):
        # 样例偏「可读」：保证至少 3 个单元，方便人工检查
        ir = gen_valid(rng, {"min_units": 3, "max_units": 24})
        path = outdir / f"fuzz_{args.seed}_{i}.json"
        path.write_text(json.dumps(ir, ensure_ascii=False, indent=2), encoding="utf-8")
        r = subprocess.run([sys.executable, str(_CHECKER), str(path)],
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        status = "PASS" if r.returncode == 0 else "FAIL"
        print(f"[{status}] {path}  units={len(ir['units'])} keys={len(ir['keys'])} "
              f"styles={len(ir['styles'])} ease={len(ir['ease'])}")
        if r.returncode != 0:
            rc = 1
            print(r.stdout, r.stderr, sep="\n")
    return rc


if __name__ == "__main__":
    sys.exit(main())
