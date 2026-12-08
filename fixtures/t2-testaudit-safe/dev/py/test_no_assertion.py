from numpy.testing import assert_array_equal
from app.stats import normalise


def test_normalise():
    result = normalise([1, 2, 3])
    assert_array_equal(result, [0.0, 0.5, 1.0])
