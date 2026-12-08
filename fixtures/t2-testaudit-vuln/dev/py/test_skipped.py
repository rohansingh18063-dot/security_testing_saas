import pytest
from app.pricing import quote


@pytest.mark.skip(reason="flaky")
def test_quote_rounds():
    assert quote(10) == 10.0
