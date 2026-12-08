# Test cases for ../py-test-audit.yml. Fake data only. Each annotation applies to the line below it.
# This file is only parsed by semgrep, never executed.
import unittest

import pytest


def compute(x=2):
    return x + 2


# ruleid: t2-py-test-skipped
@pytest.mark.skip(reason="flaky")
def test_skipped():
    assert compute() == 4


# ruleid: t2-py-test-skipped
@pytest.mark.xfail(reason="known bug")
def test_expected_failure():
    assert compute() == 5


# ok: t2-py-test-skipped
def test_runs():
    assert compute() == 4


# ruleid: t2-py-test-empty-body
def test_nothing():
    pass


# ok: t2-py-test-empty-body
def test_something():
    assert compute() == 4


# ok: t2-py-test-empty-body
def helper_not_a_test():
    pass


def test_trivial():
    # ruleid: t2-py-test-trivial-assertion
    assert True


def test_self_compare():
    x = compute()
    # ruleid: t2-py-test-trivial-assertion
    assert x == x


def test_real_compare():
    # ok: t2-py-test-trivial-assertion
    assert compute() == 4


# ruleid: t2-py-test-no-assertion
def test_only_runs_code():
    compute()


# ok: t2-py-test-no-assertion
def test_asserts():
    assert compute() == 4


# ok: t2-py-test-no-assertion
def test_raises():
    with pytest.raises(TypeError):
        compute("a")


# ok: t2-py-test-no-assertion
def test_helper():
    check_invariants(compute())


class T(unittest.TestCase):
    # ok: t2-py-test-no-assertion
    def test_unittest_style(self):
        self.assertEqual(compute(), 4)


# ok: t2-py-test-skipped
@pytest.mark.skipif(sys.platform == "win32", reason="posix only")
def test_conditional_skip():
    assert compute() == 4


# ok: t2-py-test-skipped
@pytest.mark.xfail(strict=True, reason="tracked in an issue")
def test_strict_xfail():
    assert compute() == 5


# ruleid: t2-py-test-skipped
@pytest.mark.xfail
def test_plain_xfail():
    assert compute() == 5


# ok: t2-py-test-no-assertion
def test_bare_assert_helper():
    assert_array_equal(compute(), [4])
