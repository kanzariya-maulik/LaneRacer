"""RB21 slot (2025 Red Bull side renders, 2024 front): the same top design as the RB20."""
import os
import runpy

SPEC = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "redbull.py"))["SPEC"]
