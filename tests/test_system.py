import json
import random
import sys
import unittest
from fractions import Fraction
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "python"))
from core import evaluate_json


class SystemTests(unittest.TestCase):
    def evaluate(self, matrix, rhs):
        return json.loads(evaluate_json(json.dumps({"mode": "system", "system": {"matrix": matrix, "rhs": rhs}})))

    def system(self, matrix, rhs):
        result = self.evaluate(matrix, rhs)
        self.assertTrue(result["ok"], result)
        return result["scene"]["system"]

    def test_unique_solution_and_each_step_preserves_solution(self):
        rng = random.Random(613)
        for _ in range(100):
            matrix = [[rng.randint(-5, 5) for _ in range(2)] for _ in range(2)]
            solution = [rng.randint(-5, 5) for _ in range(2)]
            rhs = [sum(a * b for a, b in zip(row, solution)) for row in matrix]
            system = self.system(matrix, rhs)
            for step in system["steps"]:
                for row in step["entries"]:
                    a, b, c = map(Fraction, row)
                    self.assertEqual(a * solution[0] + b * solution[1], c)
            determinant = matrix[0][0] * matrix[1][1] - matrix[0][1] * matrix[1][0]
            if determinant:
                self.assertEqual(system["kind"], "unique")
                self.assertEqual(system["solution"], solution)
                self.assertEqual(system["steps"][-1]["entries"], [["1", "0", str(solution[0])], ["0", "1", str(solution[1])]])

    def test_inconsistent_parallel_and_zero_constraints(self):
        for matrix, rhs, rank in [([[1, 1], [2, 2]], [2, 5], 1), ([[0, 0], [0, 0]], [0, 1], 0)]:
            system = self.system(matrix, rhs)
            self.assertEqual(system["kind"], "none")
            self.assertEqual(system["rank"], rank)
            self.assertEqual(system["augmented_rank"], rank + 1)
            self.assertIsNone(system["solution"])
            self.assertTrue(any(row[:2] == ["0", "0"] and row[2] != "0" for row in system["steps"][-1]["entries"]))

    def test_infinite_family_satisfies_original_equations(self):
        for matrix, rhs in [([[1, 2], [2, 4]], [3, 6]), ([[0, 1], [0, 2]], [3, 6])]:
            system = self.system(matrix, rhs)
            self.assertEqual(system["kind"], "infinite")
            origin = list(map(Fraction, system["solution_text"]))
            direction = list(map(Fraction, system["direction_text"]))
            for t in [-3, 0, 7]:
                vector = [a + t * b for a, b in zip(origin, direction)]
                self.assertEqual([sum(a * b for a, b in zip(row, vector)) for row in matrix], rhs)
        plane = self.system([[0, 0], [0, 0]], [0, 0])
        self.assertEqual((plane["kind"], plane["rank"]), ("infinite", 0))

    def test_row_exchange_and_fractional_answer(self):
        system = self.system([[0, 2], [3, 1]], [1, 2])
        self.assertIn("↔", system["steps"][1]["operation"])
        self.assertEqual(system["solution_text"], ["1/2", "1/2"])

    def test_decimal_coefficients_keep_readable_exact_steps(self):
        system = self.system([["0.1", "0.2"], ["0.3", "-0.1"]], ["0.3", "0.2"])
        self.assertEqual(system["solution_text"], ["1", "1"])
        self.assertEqual(system["steps"][0]["entries"][0], ["1/10", "1/5", "3/10"])

    def test_tiny_pivots_are_not_classified_as_zero(self):
        system = self.system([[1e-200, 0], [0, 1e-200]], [1e-200, 2e-200])
        self.assertEqual(system["kind"], "unique")
        self.assertEqual(system["solution"], [1, 2])
        large = self.system([[1e-308, 0], [0, 1]], [1e308, 1])
        self.assertEqual(large["kind"], "unique")
        self.assertIsNone(large["solution"])
        self.assertIsNotNone(large["solution_text"])

    def test_invalid_inputs_and_hidden_matrix_isolation(self):
        for bad in ["", "-", "1e", "Infinity", True]:
            self.assertFalse(self.evaluate([[bad, 0], [0, 1]], [0, 1])["ok"])
        self.assertFalse(self.evaluate([[1, 0], [0, 1]], [0, ""])["ok"])
        result = json.loads(evaluate_json(json.dumps({"mode": "system", "matrix": [["", 0], [0, 1]], "vector": ["", 1], "system": {"matrix": [[1, 1], [1, -1]], "rhs": [3, 1]}})))
        self.assertTrue(result["ok"])
