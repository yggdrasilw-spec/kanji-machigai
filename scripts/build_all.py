#!/usr/bin/env python3
"""全配布物を依存順にビルドする（studio → mode1〜5 → 統合版）。
統合版ビルドは既存スタジオHTMLをコピーするため、順序を固定して
古いスタジオ・モードが公開される事故を防ぐ。"""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STEPS = ["build_studio.py"] + [f"build_mode{i}.py" for i in range(1, 6)] + ["build_all_in_one.py"]
for step in STEPS:
    print(f"== {step} ==", flush=True)
    subprocess.run([sys.executable, str(ROOT / "scripts" / step)], check=True)
print("build_all: done")
