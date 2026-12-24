#!/usr/bin/env python3
"""IR 校验门禁（schema v1.1）。失败即非零退出，遵循「失败即不写入」原则。

用法：python scripts/check-ir.py <ir.json>
依赖：Python 标准库，零第三方依赖。
"""

import json
import sys
from pathlib import Path

SCHEMA_VERSION = 1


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
    for u in ir.get("units", []):
        if not isinstance(u, dict):
            errors.append("unit 必须是对象")
            continue
        uid = u.get("id")
        require(isinstance(uid, str) and uid != "", "unit 缺少合法 id")
        require(uid not in unit_ids, f"重复的 unit id: {uid}")
        require(u.get("kind") in ("text", "rect"), f"unit {uid} 的 kind 非法")
        # v1.1：Unit 只保留不可变身份 id/kind，其余属性下沉到 Key
        require(set(u.keys()) <= {"id", "kind"},
                f"unit {uid} 含可变属性（v1.1 要求 text/focus/z/st 下沉到 Key）")
        if isinstance(uid, str):
            unit_ids[uid] = u.get("kind")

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
        if "focus" in k:
            require(isinstance(k["focus"], bool), f"key {kid} 的 focus 类型错误")
        if "z" in k:
            require(isinstance(k["z"], int), f"key {kid} 的 z 类型错误")
        if "st" in k:
            require(k["st"] in style_ids, f"key {kid} 引用了不存在的样式: {k['st']}")
        if "text" in k:
            require(isinstance(k["text"], str), f"key {kid} 的 text 类型错误")
            require(unit_ids.get(kid) == "text", f"key {kid} 为 rect 单元不应有 text")
        if "e" in k:
            require(k["e"] in ease_ids, f"key {kid} 引用了不存在的缓动: {k['e']}")
        if "hold" in k:
            require(isinstance(k["hold"], bool), f"key {kid} 的 hold 类型错误")
        if kid in unit_ids and isinstance(t, (int, float)):
            keys_by_unit.setdefault(kid, []).append(t)

    for uid in unit_ids:
        ts = sorted(keys_by_unit.get(uid, []))
        require(len(ts) >= 1, f"unit {uid} 没有任何关键帧")
        require(len(ts) == len(set(ts)), f"unit {uid} 存在重复时间戳的关键帧")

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
