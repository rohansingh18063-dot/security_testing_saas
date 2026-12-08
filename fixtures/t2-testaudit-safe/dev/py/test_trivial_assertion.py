from app.util import clean


def test_clean():
    assert clean(" x ") == "x"
