import sqlite3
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

    def test_native_fallback_and_joined_words(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            database = root / 'state.sqlite'
            key = 'a' * 36
            index = {key: 'create theme demo'}
            names = {'createtheme demo'}
            self.assertIsNone(matching_effort(names, index, root, database))
            self.assertFalse(database.exists())
            db = sqlite3.connect(database)
            db.execute('CREATE TABLE threads (id TEXT, reasoning_effort TEXT)')
            db.execute('INSERT INTO threads VALUES (?, ?)', (key, 'medium'))
            db.commit()
            db.close()
            self.assertEqual(matching_effort(names, index, root, database), 'native-medium')
            index['b' * 36] = 'create theme demo'
            self.assertIsNone(matching_effort(names, index, root, database))
            del index['b' * 36]
            (root / key).write_text('high')
            self.assertEqual(matching_effort(names, index, root, database), 'high')

    def test_distinct_header_matches_are_ambiguous(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            index = {'a' * 36: 'install', 'b' * 36: 'review'}
            (root / ('a' * 36)).write_text('high')
            self.assertIsNone(matching_effort({'install', 'review'}, index, root))


if __name__ == '__main__':
    unittest.main()
