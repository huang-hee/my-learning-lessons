import subprocess
import sys
from pathlib import Path

COMMAND = Path(sys.executable).with_name("pin-check")
SAMPLE = Path(__file__).parents[1] / "samples" / "demo-project.toml"


def test_sample_has_four():
    result = subprocess.run([COMMAND, SAMPLE], capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 1
    assert len(result.stdout.splitlines()) == 4
