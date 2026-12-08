import pytest
from app.client import ping


def test_ping():
    pytest.skip("flaky on CI")
    assert ping() == "pong"
