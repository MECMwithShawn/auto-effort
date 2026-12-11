import tempfile
import unittest
from pathlib import Path

from layout import matching_effort


class EffortBadgeTest(unittest.TestCase):
    def test_duplicate_titles_require_one_runtime_record(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first, second = 'a' * 36, 'b' * 36
            index = {first: 'install', second: 'install'}
            self.assertIsNone(matching_effort({'install'}, index, root))
            (root / second).write_text('medium\n')
            self.assertEqual(matching_effort({'install'}, index, root), 'medium')
            self.assertIsNone(matching_effort({'other'}, index, root))
            (root / first).write_text('low')
            self.assertIsNone(matching_effort({'install'}, index, root))

    def test_distinct_header_matches_are_ambiguous(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            index = {'a' * 36: 'install', 'b' * 36: 'review'}
            (root / ('a' * 36)).write_text('high')
            self.assertIsNone(matching_effort({'install', 'review'}, index, root))


if __name__ == '__main__':
    unittest.main()
