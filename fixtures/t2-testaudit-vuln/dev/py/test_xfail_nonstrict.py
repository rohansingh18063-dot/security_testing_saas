import pytest
from app.parser import parse


@pytest.mark.xfail
def test_parse_nested():
    assert parse("[[1]]") == [[1]]
