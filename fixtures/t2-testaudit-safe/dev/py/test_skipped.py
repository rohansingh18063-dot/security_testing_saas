import sys
import pytest
from app.pricing import quote


@pytest.mark.skipif(sys.platform == "win32", reason="posix rounding only")
def test_quote_rounds():
    assert quote(10) == 10.0
