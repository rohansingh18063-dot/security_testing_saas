import pytest
from app.parser import parse


@pytest.mark.xfail(strict=True, reason="nested lists tracked in #123")
def test_parse_nested():
    assert parse("[[1]]") == [[1]]
