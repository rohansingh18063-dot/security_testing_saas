"""Auth tests. Values below are test-only fakes and never used outside tests."""

# test-only: fake token used by unit tests, grants access to nothing
TEST_ONLY_API_TOKEN = "sk_test_NOT_A_REAL_TOKEN_0000"


def test_token_shape():
    assert TEST_ONLY_API_TOKEN.startswith("sk_test_")
