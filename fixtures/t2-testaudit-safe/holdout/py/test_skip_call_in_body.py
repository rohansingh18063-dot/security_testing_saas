import os
import pytest
from app.client import ping


def test_ping():
    if "SERVICE_URL" not in os.environ:
        pytest.skip("needs SERVICE_URL")
    assert ping() == "pong"
