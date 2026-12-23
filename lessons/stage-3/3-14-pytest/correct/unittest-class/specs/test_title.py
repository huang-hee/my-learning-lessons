from unittest import TestCase

from session_app.session_service import clean_title
from session_app.web.errors import ApiError


class CleanTitleTest(TestCase):
    def test_accepts(self) -> None:
        for raw, expected in (
            (" 复盘", "复盘"),
            ("复盘\n", "复盘"),
            ("中", "中"),
            ("中" * 60,) * 2,
        ):
            with self.subTest(raw=raw[:5]):
                self.assertEqual(clean_title(raw), expected)

    def test_rejects(self) -> None:
        for raw in ("", "   ", "中" * 61):
            with self.subTest(length=len(raw)):
                with self.assertRaises(ApiError) as caught:
                    clean_title(raw)
                self.assertEqual(caught.exception.status, 400)
                self.assertEqual(caught.exception.details, {"fields": ["title"]})
