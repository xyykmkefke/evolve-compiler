#!/usr/bin/env python3
"""产物门禁：分档体积 + 零依赖 + 隔离兜底。失败即非零退出。

用法：python scripts/check-artifact.py <artifact.html> [--tier toy|stress]
依赖：Python 标准库，零第三方依赖。
"""
import gzip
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

# 分档预算（M0 依据 无盲区尽调.md A6 修订：不再是单一硬阈值）
BUDGET = {
    "toy":    {"raw": 30 * 1024, "gzip": 9 * 1024},
    "stress": {"raw": 120 * 1024, "gzip": 30 * 1024},
}
# M2 条件 bundle 编码标记：仅带此标记的产物要求内联 EvolveBundle 解码器
BUNDLE_MARKER = 'data-evolve-bundle="1"'
# 外部依赖特征：不得出现外部脚本/样式/导入/远程 URL
EXTERNAL = [
    r"<script[^>]+src\s*=",
    r"<link[^>]+href\s*=",
    r"@import",
    r"https?://",
    r"<iframe",
]


def check(path: Path, tier: str) -> list[str]:
    errors = []
    raw = path.read_bytes()
    text = raw.decode("utf-8", "replace")
    gz = len(gzip.compress(raw, compresslevel=9))
    b = BUDGET[tier]
    if len(raw) > b["raw"]:
        errors.append(f"体积超标 [{tier}]: raw {len(raw)} > {b['raw']}")
    if gz > b["gzip"]:
        errors.append(f"体积超标 [{tier}]: gzip {gz} > {b['gzip']}")

    for pat in EXTERNAL:
        # svg 命名空间字符串是 XML 标识，不算外部请求
        for m in re.finditer(pat, text, re.I):
            snippet = text[max(0, m.start() - 20):m.end() + 40]
            if "http://www.w3.org/2000/svg" in snippet:
                continue
            errors.append(f"外部依赖特征: {m.group(0)!r} ... {snippet.strip()!r}")
            break

    if "attachShadow" not in text or "closed" not in text:
        errors.append("缺少 Shadow DOM closed 隔离")
    if "all:initial" not in text.replace(" ", "") and "all: initial" not in text:
        errors.append("缺少 :host all:initial 重置")
    if "__evolve_ir" in text:
        errors.append("仍依赖全局 __evolve_ir（IR 必须私有于实例级 IIFE）")
    # M2 条件 bundle：仅启用 bundle 的产物必须内联解码器与实例级调用
    if BUNDLE_MARKER in text:
        if "var b =" not in text or "EvolveBundle.decodeIR(b)" not in text:
            errors.append("启用 bundle 的产物缺少 EvolveBundle.decodeIR(b) 实例级内联 bundle 解码")

    # 样式必须全部内联在 closed shadow root 内，且选择器以 :host / [data-evolve] 限定
    style_m = re.search(
        r"style\.textContent\s*=\s*(.*?);\s*sr\.appendChild\(style\)",
        text, re.S,
    )
    if not style_m:
        errors.append("缺少内联到 closed shadow root 的样式块")
    else:
        css = "".join(re.findall(r"'([^']*)'", style_m.group(1)))
        if ":host{all:initial;display:block}" not in css.replace(" ", ""):
            errors.append("缺少 :host{all:initial;display:block} 字面量")
        if "[data-evolve]" not in css or ".evolve-" not in css:
            errors.append("样式缺少 [data-evolve] + .evolve-* 作用域前缀")
        for rule in re.findall(r"([^{}]+)\{", css):
            for sel in rule.split(","):
                sel = sel.strip()
                if sel and not (sel.startswith(":host") or sel.startswith("[data-evolve]")):
                    errors.append(f"样式选择器未限定作用域: {sel!r}")

    print(f"[{tier}] {path.name}: raw={len(raw)}B gzip={gz}B "
          f"(预算 raw<={b['raw']} gzip<={b['gzip']})")
    return errors


def main() -> int:
    args = sys.argv[1:]
    if not args:
        print("用法: python scripts/check-artifact.py <artifact.html> [--tier toy|stress]",
              file=sys.stderr)
        return 2
    path = Path(args[0])
    tier = "toy"
    if "--tier" in args:
        tier = args[args.index("--tier") + 1]
    if tier not in BUDGET:
        print(f"未知档位: {tier}", file=sys.stderr)
        return 2
    if not path.is_file():
        print(f"文件不存在: {path}", file=sys.stderr)
        return 2
    errors = check(path, tier)
    if errors:
        print("产物门禁失败:")
        for e in errors:
            print("  -", e)
        return 1
    print("产物门禁通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
