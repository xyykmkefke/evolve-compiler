#!/usr/bin/env python3
"""Agent 入口文件的守卫：`llms.txt` 与 `.agents/skills/evolve-compiler/SKILL.md`。

这两个文件是给编码 agent 的入口（「让 AI 能写、能看」），最怕的是**漂移**：
命令名改了、schema 版本升了、指的链接断了，而它们没跟。这里只锁「结构契约」：
  - llms.txt 有 H1、blockquote 摘要、至少 4 个 `##` 小节、至少 6 个相对链接，且每个相对链接都存在
  - SKILL.md 有 YAML frontmatter（name / description）、含 `check` / `build` / `frames` 三个命令词
  - 两份文件都不含不可见控制字符（与文档守卫同一条教训）

运行：python -m unittest discover -s tests -v
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LLMS = ROOT / "llms.txt"
SKILL = ROOT / ".agents" / "skills" / "evolve-compiler" / "SKILL.md"
BAD_CTRL = re.compile(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f]")


class AgentEntryTests(unittest.TestCase):
    def test_llms_txt_structure(self):
        s = LLMS.read_text(encoding="utf-8")
        self.assertTrue(s.startswith("# "))
        self.assertIn("\n> ", s)
        self.assertGreaterEqual(len(re.findall(r"^## ", s, re.M)), 4)
        self.assertGreaterEqual(len(re.findall(r"^### ", s, re.M)), 0)
        self.assertIn("evolve-compiler", s)
        self.assertIn("check", s)

    def test_llms_txt_relative_links_exist(self):
        s = LLMS.read_text(encoding="utf-8")
        links = re.findall(r"\]\(([^)]+)\)", s)
        rel = [l for l in links if not re.match(r"^(https?:|mailto:|#)", l)]
        self.assertGreaterEqual(len(rel), 6, rel)
        for l in rel:
            self.assertTrue((ROOT / l.split("#")[0]).exists(), f"llms.txt 链接不存在: {l}")

    def test_skill_md_frontmatter_and_commands(self):
        s = SKILL.read_text(encoding="utf-8")
        self.assertTrue(s.startswith("---\n"))
        m = re.search(r"^---\n(.*?)\n---\n", s, re.S)
        self.assertIsNotNone(m)
        fm = m.group(1)
        self.assertIn("name: evolve-compiler", fm)
        self.assertIn("description:", fm)
        for w in ("check", "build", "frames"):
            self.assertIn(w, s)

    def test_no_control_characters(self):
        for f in (LLMS, SKILL):
            t = f.read_text(encoding="utf-8")
            self.assertIsNone(BAD_CTRL.search(t), f"{f.name} 含不可见控制字符")


if __name__ == "__main__":
    unittest.main()