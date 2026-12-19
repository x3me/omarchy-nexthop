"""Ensure QML resolves the shell palette rather than QtQuick's Color type."""
from pathlib import Path
import re
import unittest


class ColorImportsTest(unittest.TestCase):
    def test_shell_palette_references_are_qualified(self) -> None:
        root = Path(__file__).resolve().parent.parent
        for path in root.glob('*.qml'):
            source = path.read_text(encoding='utf-8')
            with self.subTest(file=path.name):
                self.assertIsNone(re.search(r'(?<![\w.])Color\.', source))
                if 'Commons.Color.' in source:
                    self.assertIn('import qs.Commons as Commons', source)


if __name__ == '__main__':
    unittest.main()
