import json
import math
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "python"))
from core import evaluate_json
from lab_math import fit_line, multiply_matrices, orthogonal_projection


class ProjectionFitTests(unittest.TestCase):
    def evaluate(self, mode, **options):
        return json.loads(evaluate_json(json.dumps({"mode": mode, **options})))

    def test_projection_example_and_matrix_identities(self):
        projection = orthogonal_projection([1, 3], [2, 1])
        self.assertEqual(projection["projected"], [2, 1])
        self.assertEqual(projection["residual"], [-1, 2])
        self.assertAlmostEqual(projection["distance"], math.sqrt(5))
        rng = random.Random(712)
        for _ in range(100):
            vector = [rng.randint(-10, 10) for _ in range(2)]
            direction = [rng.randint(-10, 10) for _ in range(2)]
            if not any(direction):
                continue
            projection = orthogonal_projection(vector, direction)
            self.assertEqual(projection["orthogonality"], "0")
            matrix = projection["matrix"]
            square = multiply_matrices(matrix, matrix)
            self.assertEqual(matrix[0][1], matrix[1][0])
            for i in range(2):
                self.assertAlmostEqual(projection["projected"][i] + projection["residual"][i], vector[i])
                for j in range(2):
                    self.assertAlmostEqual(matrix[i][j], square[i][j])
            for t in [-5, -1, 0, 1, 5]:
                distance = math.hypot(*[v - t * d for v, d in zip(vector, direction)])
                self.assertGreaterEqual(distance + 1e-10, projection["distance"])

    def test_projection_is_independent_of_direction_scale(self):
        for direction in [[2, 1], [-4, -2], [2e-200, 1e-200], [2e200, 1e200]]:
            result = orthogonal_projection([1, 3], direction)
            self.assertEqual(result["projected"], [2, 1])
        self.assertEqual(orthogonal_projection([2, 0], [0, 1])["projected"], [0, 0])
        self.assertEqual(orthogonal_projection([0, 0], [1, 1])["distance"], 0)

    def test_zero_direction_can_be_recovered_without_an_input_error(self):
        result = self.evaluate("projection", projection={"vector": [2, 3], "direction": [0, 0]})
        self.assertTrue(result["ok"])
        self.assertFalse(result["scene"]["projection"]["available"])
        self.assertIn("不能为零", result["scene"]["projection"]["message"])

    def test_line_fit_example_and_exact_data(self):
        result = fit_line([[-2, -1], [-1, 0], [0, 2], [1, 2], [2, 4]])
        self.assertEqual(result["slope"], 1.2)
        self.assertEqual(result["intercept"], 1.4)
        self.assertEqual(result["sse"], 0.8)
        self.assertEqual(result["normal_residual"], [0, 0])
        exact = fit_line([[i, 2 * i - 3] for i in range(-3, 4)])
        self.assertEqual((exact["slope"], exact["intercept"], exact["sse"], exact["r_squared"]), (2, -3, 0, 1))

    def test_random_fit_normal_conditions_and_optimality(self):
        rng = random.Random(713)
        for _ in range(100):
            points = [[i, rng.randint(-10, 10)] for i in range(-3, 4)]
            result = fit_line(points)
            self.assertEqual(result["normal_residual"], [0, 0])
            self.assertAlmostEqual(sum(result["residuals"]), 0)
            self.assertAlmostEqual(sum(x * residual for (x, _), residual in zip(points, result["residuals"])), 0)
            for dm, db in [(-1, 0), (1, 0), (0, -1), (0, 1), (0.3, -0.2)]:
                candidate = sum((y - (result["slope"] + dm) * x - result["intercept"] - db) ** 2 for x, y in points)
                self.assertGreaterEqual(candidate + 1e-9, result["sse"])

    def test_degenerate_design_and_constant_response(self):
        fit = fit_line([[2, 1], [2, 3], [2, 5]])
        self.assertFalse(fit["unique"])
        self.assertEqual((fit["rank"], fit["slope"], fit["intercept"], fit["sse"]), (1, 0, 3, 8))
        self.assertIn("不能唯一确定", fit["message"])
        constant = fit_line([[-2, 4], [2, 4]])
        self.assertEqual(constant["sse"], 0)
        self.assertIsNone(constant["r_squared"])
        tiny = fit_line([[0, 0], [1e-200, 2e-200]])
        self.assertEqual(tiny["rank"], 2)
        self.assertEqual(tiny["slope"], 2)

    def test_centering_handles_large_offset_and_sse_overflow(self):
        fit = fit_line([[1e12 + i, 3 * i + 2] for i in range(4)])
        self.assertEqual(fit["slope"], 3)
        self.assertEqual(fit["intercept"], 2 - 3e12)
        self.assertEqual(fit["sse"], 0)
        large = fit_line([[0, 1e200], [1, -1e200], [2, 1e200]])
        self.assertIsNone(large["sse"])
        self.assertNotEqual(large["sse_text"], "0")

    def test_validation_and_hidden_input_isolation(self):
        for count in [0, 1, 13]:
            self.assertFalse(self.evaluate("least_squares", fit={"points": [[0, 1]] * count})["ok"])
        self.assertFalse(self.evaluate("least_squares", fit={"points": [["", 1], [2, 3]]})["ok"])
        self.assertFalse(self.evaluate("projection", projection={"vector": ["1e", 1], "direction": [2, 1]})["ok"])
        for mode, options in [("projection", {"projection": {"vector": [1, 3], "direction": [2, 1]}}), ("least_squares", {"fit": {"points": [[0, 1], [1, 2]]}})]:
            result = self.evaluate(mode, matrix=[["", 0], [0, 1]], vector=["", ""], **options)
            self.assertTrue(result["ok"], result)
