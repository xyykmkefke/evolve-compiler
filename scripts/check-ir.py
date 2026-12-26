#!/usr/bin/env python3
"""IR 校验门禁（schema v1.5，兼容 v1.1/v1.2/v1.3/v1.4）。失败即非零退出，遵循「失败即不写入」原则。

用法：python scripts/check-ir.py <ir.json>
依赖：Python 标准库，零第三方依赖。
"""

import json
import re
import sys
from pathlib import Path

# Windows 控制台默认不是 UTF-8（GitHub Actions 的 windows runner 是 charmap），
# 直接 print 中文会 UnicodeEncodeError 让门禁在 Windows 上假失败。这里强制 UTF-8 输出。
try:  # pragma: no cover
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # pragma: no cover
    pass

SCHEMA_VERSION = 1
KINDS = ("text", "rect", "link")
ANCHORS = ("center", "top", "bottom", "left", "right")
ALIGNS = ("left", "center", "right")
UNIT_FIELDS = {
    "text": {"id", "kind", "parent"},
    "rect": {"id", "kind", "parent"},
    "link": {"id", "kind", "parent", "from", "to", "fromAnchor", "toAnchor", "arrow"},
}
LINK_FORBIDDEN_KEYS = ("x", "y", "s")  # text 由下方统一检查并给出带类型的报错
# v1.4：Key 级颜色仅接受不带 alpha 的 #RGB / #RRGGBB（alpha 沿用 a / opacity）
HEX_COLOR = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


def check(ir: dict) -> list[str]:
    errors = []

    def require(cond, msg):
        if not cond:
            errors.append(msg)

    require(isinstance(ir, dict), "顶层必须是对象")
    if not isinstance(ir, dict):
        return errors

    for key, typ in [("v", int), ("w", int), ("h", int), ("fps", int),
                     ("dur", (int, float)), ("ease", list), ("styles", list),
                     ("units", list), ("keys", list)]:
        require(key in ir and isinstance(ir[key], typ), f"缺少或类型错误的字段: {key}")

    require(ir.get("v") == SCHEMA_VERSION, f"不支持的 schema 版本: {ir.get('v')}")
    require(ir.get("w", 0) > 0 and ir.get("h", 0) > 0, "画布宽高必须为正")
    require(ir.get("fps", 0) > 0, "fps 必须为正")
    require(ir.get("dur", 0) > 0, "dur 必须为正")
    # v1.5：可选画布背景 bg（不带 alpha 的 #RGB / #RRGGBB；缺省 #0d1117）
    if "bg" in ir:
        require(isinstance(ir["bg"], str) and bool(HEX_COLOR.match(ir["bg"])),
                f"顶层 bg 非法（须为不带 alpha 的 #RGB / #RRGGBB）: {ir['bg']!r}")

    ease_ids = set()
    for e in ir.get("ease", []):
        if isinstance(e, dict) and isinstance(e.get("id"), str):
            ease_ids.add(e["id"])
            require(e.get("type") in ("cubic-bezier", "linear", "step"),
                    f"缓动 {e['id']} 的 type 非法")

    style_ids = set()
    for s in ir.get("styles", []):
        if isinstance(s, dict) and isinstance(s.get("id"), str):
            style_ids.add(s["id"])
            require(isinstance(s.get("fill"), str), f"样式 {s['id']} 缺少 fill")
    require(len(style_ids) >= 1, "styles 定义表不能为空（v1.1 修复 F3）")

    unit_ids = {}
    unit_list = []
    for u in ir.get("units", []):
        if not isinstance(u, dict):
            errors.append("unit 必须是对象")
            continue
        uid = u.get("id")
        kind = u.get("kind")
        require(isinstance(uid, str) and uid != "", "unit 缺少合法 id")
        require(uid not in unit_ids, f"重复的 unit id: {uid}")
        require(kind in KINDS, f"unit {uid} 的 kind 非法")
        # v1.1：Unit 只保留不可变身份，其余属性下沉到 Key；
        # v1.2：新增不可变层级/连接声明字段
        if kind in UNIT_FIELDS:
            require(set(u.keys()) <= UNIT_FIELDS[kind],
                    f"unit {uid} 含非法字段（v1.2 要求可变属性下沉到 Key）")
        if isinstance(uid, str):
            unit_ids[uid] = kind
            unit_list.append(u)

    # v1.2：parent 引用校验（必须指向存在且非 link 的单元，禁自引用）
    parent_of = {}
    for u in unit_list:
        uid = u["id"]
        if "parent" not in u:
            continue
        p = u["parent"]
        require(isinstance(p, str) and p != "", f"unit {uid} 的 parent 类型错误")
        if not isinstance(p, str) or p == "":
            continue
        require(p != uid, f"unit {uid} 的 parent 不能指向自身")
        require(p in unit_ids, f"unit {uid} 的 parent 引用了不存在的 unit: {p}")
        if p in unit_ids:
            require(unit_ids[p] != "link",
                    f"unit {uid} 的 parent 不能指向 link 单元: {p}")
        if p != uid and p in unit_ids and unit_ids[p] != "link":
            parent_of[uid] = p

    # v1.2：parent 环检测（DFS/拓扑展开，报出完整环路径）
    visited = set()
    for uid in unit_ids:
        if uid in visited:
            continue
        chain = []
        index = {}
        cur = uid
        while cur is not None and cur in parent_of:
            if cur in index:
                cycle = chain[index[cur]:] + [cur]
                errors.append("parent 引用存在环: " + " -> ".join(cycle))
                break
            if cur in visited:
                break
            index[cur] = len(chain)
            chain.append(cur)
            cur = parent_of[cur]
        visited.update(chain)

    # v1.2：link 端点与锚点/箭头声明校验
    for u in unit_list:
        if u["id"] not in unit_ids or unit_ids[u["id"]] != "link":
            continue
        uid = u["id"]
        for f in ("from", "to"):
            ref = u.get(f)
            require(isinstance(ref, str) and ref != "", f"link {uid} 缺少合法 {f}")
            if not isinstance(ref, str) or ref == "":
                continue
            require(ref in unit_ids, f"link {uid} 的 {f} 引用了不存在的 unit: {ref}")
            if ref in unit_ids:
                require(unit_ids[ref] != "link",
                        f"link {uid} 的 {f} 不能指向 link 单元: {ref}")
        for f in ("fromAnchor", "toAnchor"):
            if f in u:
                require(u[f] in ANCHORS, f"link {uid} 的 {f} 非法: {u[f]}")
        if "arrow" in u:
            require(isinstance(u["arrow"], bool), f"link {uid} 的 arrow 类型错误")

    keys_by_unit = {}
    dur = ir.get("dur", 0)
    for k in ir.get("keys", []):
        if not isinstance(k, dict):
            errors.append("key 必须是对象")
            continue
        kid = k.get("id")
        require(kid in unit_ids, f"key 引用了不存在的 unit: {kid}")
        t = k.get("t")
        require(isinstance(t, (int, float)) and 0 <= t <= dur, f"key {kid} 的 t 越界: {t}")
        for f in ("x", "y"):
            if f in k:
                require(isinstance(k[f], (int, float)), f"key {kid} 的 {f} 类型错误")
        if "a" in k:
            require(isinstance(k["a"], (int, float)) and 0 <= k["a"] <= 1,
                    f"key {kid} 的可见性 a 越界")
        if "s" in k:
            require(isinstance(k["s"], (int, float)) and k["s"] > 0,
                    f"key {kid} 的缩放 s 非法")
        # v1.3：rect 可选宽高 w/h（px，> 0）；仅 kind="rect" 允许
        for f in ("w", "h"):
            if f in k:
                require(isinstance(k[f], (int, float)) and not isinstance(k[f], bool)
                        and k[f] > 0,
                        f"key {kid} 的 {f} 非法（须为 > 0 的数值）")
                require(unit_ids.get(kid) == "rect",
                        f"key {kid} 为 {unit_ids.get(kid)} 单元不应有 w/h")
        # v1.5：rect 可选圆角 r（px，>= 0，可插值；仅 kind="rect" 允许）
        if "r" in k:
            require(isinstance(k["r"], (int, float)) and not isinstance(k["r"], bool)
                    and k["r"] >= 0, f"key {kid} 的 r 非法（须为 >= 0 的数值）")
            require(unit_ids.get(kid) == "rect",
                    f"key {kid} 为 {unit_ids.get(kid)} 单元不应有 r")
        # v1.5：text 可选对齐 align（left/center/right，离散；仅 kind="text" 允许）
        if "align" in k:
            require(k["align"] in ALIGNS, f"key {kid} 的 align 非法: {k['align']!r}")
            require(unit_ids.get(kid) == "text",
                    f"key {kid} 为 {unit_ids.get(kid)} 单元不应有 align")
        if "focus" in k:
            require(isinstance(k["focus"], bool), f"key {kid} 的 focus 类型错误")
        if "z" in k:
            require(isinstance(k["z"], int), f"key {kid} 的 z 类型错误")
        if "st" in k:
            require(k["st"] in style_ids, f"key {kid} 引用了不存在的样式: {k['st']}")
        # v1.4：Key 级可选颜色插值 fill/stroke（#RGB / #RRGGBB，不带 alpha）
        for f in ("fill", "stroke"):
            if f in k:
                require(isinstance(k[f], str) and bool(HEX_COLOR.match(k[f])),
                        f"key {kid} 的 {f} 非法（须为不带 alpha 的 #RGB / #RRGGBB）: {k[f]!r}")
        if unit_ids.get(kid) == "link":
            for f in LINK_FORBIDDEN_KEYS:
                require(f not in k, f"key {kid} 为 link 单元不应有 {f}")
        if "text" in k:
            require(isinstance(k["text"], str), f"key {kid} 的 text 类型错误")
            require(unit_ids.get(kid) == "text",
                    f"key {kid} 为 {unit_ids.get(kid)} 单元不应有 text")
        if "e" in k:
            require(k["e"] in ease_ids, f"key {kid} 引用了不存在的缓动: {k['e']}")
        if "hold" in k:
            require(isinstance(k["hold"], bool), f"key {kid} 的 hold 类型错误")
        if kid in unit_ids and isinstance(t, (int, float)):
            keys_by_unit.setdefault(kid, []).append(t)

    for uid in unit_ids:
        # schema 要求「同一 id 内 t 严格递增」，指 keys 数组里的**声明顺序**（不是排序后）。
        # 早先只查了「重复」，逆序声明（如先 100 后 50）会被放行——fuzz 抓到的契约漏洞，此处补上。
        ts = keys_by_unit.get(uid, [])
        require(len(ts) >= 1, f"unit {uid} 没有任何关键帧")
        for i in range(len(ts) - 1):
            if not (ts[i] < ts[i + 1]):
                kind = "重复" if ts[i] == ts[i + 1] else "未严格递增（声明顺序）"
                errors.append(f"unit {uid} 的关键帧时间戳{kind}: t={ts[i]} 后接 t={ts[i + 1]}")
                break

    return errors


def main() -> int:
    if len(sys.argv) != 2:
        print("用法: python scripts/check-ir.py <ir.json>", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    if not path.is_file():
        print(f"文件不存在: {path}", file=sys.stderr)
        return 2
    try:
        ir = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        print(f"JSON 解析失败: {e}", file=sys.stderr)
        return 1

    errors = check(ir)
    if errors:
        print(f"IR 校验失败（{len(errors)} 项）:")
        for e in errors:
            print(f"  - {e}")
        return 1
    print(f"IR 校验通过: {path} ({len(ir['units'])} units, {len(ir['keys'])} keys, "
          f"{len(ir['styles'])} styles)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
