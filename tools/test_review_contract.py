"""Exercise optional comments in generated and third-party descriptors."""
import copy
import json
from pathlib import Path
import unittest

from rebuild_index import validate


class CommentContract(unittest.TestCase):
    def setUp(self):
        self.source = json.loads((Path(__file__).resolve().parents[1] / 'drivers/esjzone.json').read_bytes())

    def test_independent_capabilities(self):
        for area in ('reviews', 'chapterReviews'):
            for field in ('composeAnchor', 'replyPrefix'):
                source = copy.deepcopy(self.source)
                rule = source['htmlReviews'][area]
                self.assertIn(field, rule)
                rule.pop('nativeForm')
                del rule[field]
                validate(source)
                for bad in ('', '#anchor', '/other', 'https://example.org/', 'x'*65):
                    rule[field] = bad
                    with self.assertRaises(ValueError):
                        validate(source)

    def test_read_only_without_account(self):
        self.source.pop('webAccount')
        self.source.pop('sections')
        with self.assertRaises(ValueError):
            validate(self.source)
        for rule in self.source['htmlReviews'].values():
            rule.pop('nativeForm')
            rule.pop('composeAnchor')
            rule.pop('replyPrefix')
        validate(self.source)

    def test_native_forms(self):
        for area in ('reviews','chapterReviews'):
            for action in ('publish','reply'):
                source = copy.deepcopy(self.source)
                rule = source['htmlReviews'][area]
                form = rule['nativeForm'][action]
                rule['nativeForm'] = {action: form}
                validate(source)
                for key in ('editor','submit','form') + (('trigger','target','attribute') if action == 'reply' else ()):
                    value = form.pop(key)
                    with self.assertRaises(ValueError):
                        validate(source)
                    form[key] = value
                form['script'] = 'unsupported'
                with self.assertRaises(ValueError):
                    validate(source)

    def test_conflicting_protocols(self):
        self.source['community'] = {'reviews': {'list': {'path': '/reviews'}}}
        with self.assertRaises(ValueError):
            validate(self.source)


if __name__ == '__main__':
    unittest.main()
