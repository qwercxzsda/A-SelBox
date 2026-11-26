"""Behavior tests for the single Python precision boundary."""

import unittest
from decimal import Decimal, Inexact, Rounded, localcontext

from ...src.numeric import NUMERIC_PRECISION_BOUND, ZERO, Numeric, NumericBoundError


class TestNumeric(unittest.TestCase):
    def test_construction_preserves_decimal_digits_and_scale(self) -> None:
        value = Decimal("123456789012345678901234567890.123400")

        with localcontext() as context:
            context.prec = 2
            number = Numeric(value)

        self.assertEqual(number.value.as_tuple(), value.as_tuple())
        self.assertEqual(str(number), str(value))
        self.assertEqual(Numeric(number), number)

    def test_construction_checks_coefficient_and_exponent_precision(self) -> None:
        bound = NUMERIC_PRECISION_BOUND
        for value in ("9" * bound, f"1E{bound - 1}", f"1E-{bound}"):
            with self.subTest(value=value):
                self.assertEqual(Numeric(value).value, Decimal(value))
        for value in ("9" * (bound + 1), f"1E{bound}", f"1E-{bound + 1}"):
            with self.subTest(value=value), self.assertRaises(NumericBoundError):
                Numeric(value)

    def test_construction_rejects_non_finite_values(self) -> None:
        for value in ("NaN", "sNaN", "Infinity", "-Infinity"):
            with self.subTest(value=value), self.assertRaises(NumericBoundError):
                Numeric(value)

    def test_binary_floats_and_booleans_cannot_enter_financial_arithmetic(self) -> None:
        for value in (0.1, True, False):
            with self.subTest(value=value), self.assertRaises(TypeError):
                Numeric(value)
        number = Numeric("0.10")
        with self.assertRaises(TypeError):
            _ = number + True

    def test_addition_is_exact_under_a_rounding_trapping_context(self) -> None:
        left = Numeric("12345678901234567890.12345")
        right = Numeric("0.000000000000000000001")
        with localcontext() as context:
            context.prec = 2
            context.traps[Inexact] = True
            context.traps[Rounded] = True
            self.assertEqual(left + right, Numeric("12345678901234567890.123450000000000000001"))
            self.assertEqual(sum((left, right), ZERO), left + right)

    def test_each_sum_is_checked_during_construction(self) -> None:
        maximum = Numeric("9" * NUMERIC_PRECISION_BOUND)
        smallest = Numeric(f"1E-{NUMERIC_PRECISION_BOUND}")
        for other in (1, smallest):
            with self.subTest(other=other), self.assertRaises(NumericBoundError):
                _ = maximum + other

    def test_zero_sums_preserve_their_exact_decimal_scale(self) -> None:
        self.assertEqual(
            (Numeric("1.000") + Numeric(-1)).value.as_tuple(), Decimal("0.000").as_tuple()
        )

    def test_numeric_has_numeric_comparison_semantics(self) -> None:
        number = Numeric("1.00")
        self.assertEqual(number, Numeric(1))
        self.assertEqual(hash(number), hash(Decimal(1)))
        self.assertLess(Numeric("0.9"), number)
        self.assertFalse(ZERO)


if __name__ == "__main__":
    unittest.main()
