from app.auth import login_target


def test_login_redirects():
    assert login_target('/home') == '/home'
