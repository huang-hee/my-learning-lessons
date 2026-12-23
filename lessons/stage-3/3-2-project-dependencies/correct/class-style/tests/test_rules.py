import tempfile
import unittest
from pathlib import Path

from pin_check.rules import Report


class ReportTest(unittest.TestCase):
    def test_lines(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "pyproject.toml")
            path.write_text(
                '[project]\ndependencies = ["a==1", "b", "c~=2.0", "d==3.*"]\n', encoding="utf-8"
            )
            names = [line.split()[0] for line in Report(path).lines()]
            self.assertEqual(names, ["b", "c~=2.0", "d==3.*"])
