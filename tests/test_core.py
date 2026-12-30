import importlib.util
import json
from pathlib import Path
import unittest
import sys
import math
import random


module_path = Path(__file__).resolve().parents[1] / "src" / "python" / "core.py"
sys.path.insert(0, str(module_path.parent))
spec = importlib.util.spec_from_file_location("core", module_path)
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)
from lab_math import inverse_matrix, matrix_summary, multiply_matrices, real_eigenvectors


class CoreTests(unittest.TestCase):
    def evaluate(self, matrix=None, vector=None, progress=1, **extra):
        return json.loads(core.evaluate_json(json.dumps({
            "matrix": matrix if matrix is not None else [[1, 0], [0, 1]],
            "vector": vector if vector is not None else [2, 1],
            "progress": progress,
            **extra,
        })))

    def test_identity_preserves_arbitrary_vector(self):
        self.assertEqual(core.transform_vector([[1, 0], [0, 1]], [-2.5, 7]), [-2.5, 7])

    def test_rotation_preserves_length_and_orientation(self):
        vector = core.transform_vector(core.PRESETS["rotation"]["matrix"], [1, 0])
        self.assertAlmostEqual(sum(value**2 for value in vector), 1)
        self.assertAlmostEqual(vector[1], 0.5)
        self.assertGreater(vector[0], 0)

    def test_shear_changes_x_in_proportion_to_y(self):
        self.assertEqual(core.transform_vector(core.PRESETS["shear"]["matrix"], [2, 4]), [5, 4])

    def test_all_scenes_serialize_and_basis_matches_columns(self):
        for name in core.PRESETS:
            with self.subTest(preset=name):
                scene = json.loads(core.scene_json(name))
                self.assertEqual(scene["basis"], list(map(list, zip(*scene["matrix"]))))
                self.assertEqual(len(scene["grid"]), 50)
                self.assertEqual(scene["preset"], name)

    def test_custom_matrix_and_scientific_notation(self):
        result = self.evaluate([["2e0", "1"], ["-1", "0"]], ["3", "-2"])
        self.assertTrue(result["ok"])
        self.assertEqual(result["scene"]["transformed_vector"], [4, -3])

    def test_zero_matrix_collapses_plane_but_preserves_input(self):
        result = self.evaluate([[0, 0], [0, 0]], [-2, 3])
        scene = result["scene"]
        self.assertTrue(result["ok"])
        self.assertEqual(scene["vector"], [-2, 3])
        self.assertEqual(scene["transformed_vector"], [0, 0])
        self.assertTrue(all(point == [0, 0] for segment in scene["grid"] for point in segment))

    def test_singular_matrix_can_send_nonzero_vector_to_zero(self):
        result = self.evaluate([[1, 2], [2, 4]], [2, -1])
        self.assertTrue(result["ok"])
        self.assertEqual(result["scene"]["transformed_vector"], [0, 0])

    def test_negative_scale_reflects_vector(self):
        self.assertEqual(self.evaluate([[-1, 0], [0, 1]], [2, -3])["scene"]["transformed_vector"], [-2, -3])

    def test_animation_start_middle_and_end(self):
        matrix = [[2, 1], [-1, 0]]
        for progress, expected in [(0, [3, -2]), (0.5, [3.5, -2.5]), (1, [4, -3])]:
            with self.subTest(progress=progress):
                scene = self.evaluate(matrix, [3, -2], progress)["scene"]
                self.assertEqual(scene["transformed_vector"], expected)
                self.assertEqual(scene["target_matrix"], matrix)
                self.assertEqual(scene["target_vector"], [4, -3])

    def test_empty_partial_and_nonfinite_inputs_return_errors(self):
        for value in ["", "  ", "-", "1e", "abc", "NaN", "Infinity", "1e309", True, None]:
            with self.subTest(value=value):
                self.assertFalse(self.evaluate([[value, 0], [0, 1]])["ok"])
                self.assertFalse(self.evaluate(vector=[value, 0])["ok"])

    def test_overflow_is_reported_instead_of_returning_infinity(self):
        result = self.evaluate([["1e308", 0], [0, 1]], ["1e308", 1])
        self.assertFalse(result["ok"])
        self.assertIn("数值过大", result["error"])

    def test_progress_and_shape_validation(self):
        for progress in [-0.01, 1.01, "NaN"]:
            self.assertFalse(self.evaluate(progress=progress)["ok"])
        for matrix in [[], [[1, 0]], [[1], [0, 1]]]:
            self.assertFalse(self.evaluate(matrix)["ok"])
        self.assertFalse(self.evaluate(vector=[1])["ok"])
        self.assertFalse(self.evaluate(grid_step=0)["ok"])

    def test_zero_vector_and_small_values_remain_finite(self):
        self.assertEqual(self.evaluate(vector=[0, 0])["scene"]["transformed_vector"], [0, 0])
        result = self.evaluate([["1e-200", 0], [0, "-1e-200"]])
        self.assertTrue(result["ok"])
        self.assertEqual(result["scene"]["transformed_vector"], [2e-200, -1e-200])

    def test_signed_and_geometric_area(self):
        scene = self.evaluate([[-2, 0], [0, 3]], mode="area")["scene"]
        self.assertEqual(scene["analysis"]["determinant"], -6)
        self.assertEqual(scene["analysis"]["area_text"], "6")
        self.assertEqual(scene["analysis"]["sign"], -1)
        self.assertEqual(scene["square"], [[0, 0], [-2, 0], [-2, 3], [0, 3]])

    def test_rank_and_near_singularity_are_distinct(self):
        for matrix, rank in [([[0, 0], [0, 0]], 0), ([[1, 2], [2, 4]], 1), ([[1, 0], [0, 1e-14]], 2)]:
            with self.subTest(rank=rank):
                summary = matrix_summary(matrix)
                self.assertEqual(summary["rank"], rank)
                self.assertEqual(summary["invertible"], rank == 2)
        self.assertTrue(matrix_summary([[1, 0], [0, 1e-14]])["near_singular"])

    def test_determinant_underflow_does_not_imply_zero_rank(self):
        summary = matrix_summary([[1e-200, 0], [0, 2e-200]])
        self.assertEqual(summary["rank"], 2)
        self.assertIsNone(summary["determinant"])
        self.assertNotEqual(summary["determinant_text"], "0")

    def test_current_area_follows_animation(self):
        for progress, determinant, rank in [(0, 1, 2), (0.5, 0, 1), (1, -1, 2)]:
            scene = self.evaluate([[-1, 0], [0, 1]], progress=progress, mode="area")["scene"]
            self.assertEqual(scene["analysis"]["determinant"], determinant)
            self.assertEqual(scene["analysis"]["rank"], rank)

    def test_linear_combination_negative_and_zero_coefficients(self):
        result = self.evaluate(mode="combination", combination={"u": [2, 1], "w": [-1, 3], "alpha": -2, "beta": 0.5})
        self.assertTrue(result["ok"])
        self.assertEqual(result["scene"]["combination"]["result"], [-4.5, -0.5])
        result = self.evaluate(mode="combination", combination={"u": [2, 1], "w": [-1, 3], "alpha": 0, "beta": 0})
        self.assertEqual(result["scene"]["combination"]["result"], [0, 0])
        self.assertEqual(result["scene"]["combination"]["span"]["rank"], 2)

    def test_combination_span_and_hidden_matrix_isolation(self):
        for u, w, rank in [([0, 0], [0, 0], 0), ([1, 2], [-2, -4], 1), ([1, 0], [0, 1], 2)]:
            result = self.evaluate([["", 0], [0, 1]], mode="combination", combination={"u": u, "w": w, "alpha": 1, "beta": 1})
            self.assertTrue(result["ok"])
            self.assertEqual(result["scene"]["combination"]["span"]["rank"], rank)

    def test_combination_rejects_invalid_coefficient(self):
        self.assertFalse(self.evaluate(mode="combination", combination={"u": [1, 0], "w": [0, 1], "alpha": "-", "beta": 1})["ok"])

    def test_real_eigenpairs_satisfy_equation(self):
        matrices = [[[2, 1], [1, 2]], [[1, 3], [0, -2]], [[1e-200, 0], [0, 2e-200]], [[1, 0], [0, 1e-300]], [[2, 1], [0, 2]], [[0, 1], [0, 0]]]
        for matrix in matrices:
            with self.subTest(matrix=matrix):
                result = real_eigenvectors(matrix, [1, 0])
                self.assertEqual(result["kind"], "real")
                scale = max(abs(item) for row in matrix for item in row)
                for pair in result["pairs"]:
                    self.assertAlmostEqual(math.hypot(*pair["direction"]), 1)
                    transformed = core.transform_vector([[item / scale for item in row] for row in matrix], pair["direction"])
                    for actual, component in zip(transformed, pair["direction"]):
                        self.assertAlmostEqual(actual, pair["value"] / scale * component, delta=1e-10)

    def test_repeated_eigenvalue_has_one_or_all_directions(self):
        jordan = real_eigenvectors([[2, 1], [0, 2]], [1, 0])
        self.assertEqual(jordan["kind"], "real")
        self.assertEqual(len(jordan["pairs"]), 1)
        self.assertEqual(jordan["pairs"][0]["multiplicity"], 2)
        for scalar in [0, 1, -2]:
            result = real_eigenvectors([[scalar, 0], [0, scalar]], [1, 0])
            self.assertEqual(result["kind"], "all")
            self.assertIsNone(result["pairs"][0]["direction"])

    def test_complex_eigenvalues_are_not_drawn_as_real_directions(self):
        for matrix in [[[0, -1], [1, 0]], [[1, -1e-200], [1e-200, 1]]]:
            result = real_eigenvectors(matrix, [1, 0])
            self.assertEqual(result["kind"], "none")
            self.assertEqual(result["pairs"], [])

    def test_negative_and_zero_eigenvalue_effects(self):
        result = real_eigenvectors([[-1, 0], [0, 0]], [1, 0])
        self.assertIn("反向", next(pair for pair in result["pairs"] if pair["value"] == -1)["effect"])
        self.assertIn("压到零", next(pair for pair in result["pairs"] if pair["value"] == 0)["effect"])
        self.assertIn("零向量不能", real_eigenvectors([[1, 0], [0, 1]], [0, 0])["selected"])

    def test_eigen_scene_uses_current_matrix(self):
        scene = self.evaluate([[0, -1], [1, 0]], progress=0, mode="eigen")["scene"]
        self.assertEqual(scene["eigen"]["kind"], "all")
        scene = self.evaluate([[0, -1], [1, 0]], progress=1, mode="eigen")["scene"]
        self.assertEqual(scene["eigen"]["kind"], "none")

    def test_seeded_integer_matrices_preserve_eigenpair_residuals(self):
        generator = random.Random(2026)
        for _ in range(100):
            matrix = [[generator.randint(-8, 8) for _ in range(2)] for _ in range(2)]
            a, b = matrix[0]
            c, d = matrix[1]
            discriminant = (a - d) ** 2 + 4 * b * c
            result = real_eigenvectors(matrix, [1, 1])
            with self.subTest(matrix=matrix):
                if discriminant < 0:
                    self.assertEqual(result["kind"], "none")
                else:
                    self.assertIn(result["kind"], ["real", "all"])
                    for pair in result["pairs"]:
                        vector = pair["direction"] or [1, 1]
                        transformed = core.transform_vector(matrix, vector)
                        for actual, component in zip(transformed, vector):
                            self.assertAlmostEqual(actual, pair["value"] * component, delta=1e-10)

    def test_oblique_presets_have_non_axis_aligned_eigenvectors(self):
        examples = {
            "oblique_scale": [(2, 1), (1, -1)],
            "oblique_reflection": [(1, 1), (-1, -1)],
            "oblique_axes": [(1, 1), (0.5, 2)],
        }
        for name, expected in examples.items():
            with self.subTest(preset=name):
                result = self.evaluate(mode="eigen", preset=name)
                self.assertTrue(result["ok"])
                pairs = result["scene"]["eigen"]["pairs"]
                self.assertEqual(len(pairs), 2)
                for pair, (value, slope) in zip(pairs, expected):
                    self.assertAlmostEqual(pair["value"], value)
                    x, y = pair["direction"]
                    self.assertGreater(abs(x), 0.1)
                    self.assertGreater(abs(y), 0.1)
                    self.assertAlmostEqual(y / x, slope)

    def test_composition_order_and_staged_path(self):
        a = [[0, -1], [1, 0]]
        b = [[1, 1], [0, 1]]
        expected = [(0, [2, 1]), (0.25, [2.5, 1]), (0.5, [3, 1]), (0.75, [1, 2]), (1, [-1, 3])]
        for progress, vector in expected:
            with self.subTest(progress=progress):
                result = self.evaluate(a, [2, 1], progress, mode="compose", composition={"matrix_b": b, "order": "AB"})
                self.assertTrue(result["ok"])
                scene = result["scene"]
                self.assertEqual(scene["transformed_vector"], vector)
                self.assertEqual(scene["target_matrix"], [[0, -1], [1, 1]])
                self.assertEqual(scene["journey"]["alternative_vector"], [1, 2])
                self.assertEqual(scene["input_matrix"], a)
        reversed_scene = self.evaluate(a, [2, 1], mode="compose", composition={"matrix_b": b, "order": "BA"})["scene"]
        self.assertEqual(reversed_scene["target_matrix"], [[1, -1], [1, 0]])
        self.assertEqual(reversed_scene["transformed_vector"], [1, 2])

    def test_composition_preserves_zero_and_commuting_cases(self):
        result = self.evaluate([[1, 0], [0, 1]], mode="compose", composition={"matrix_b": [[1, 1], [0, 1]], "order": "AB"})
        self.assertTrue(result["scene"]["journey"]["same_product"])
        result = self.evaluate([[0, 0], [0, 0]], mode="compose", composition={"matrix_b": [[1, 0], [0, 0]], "order": "BA"})
        self.assertTrue(result["ok"])
        self.assertEqual(result["scene"]["transformed_vector"], [0, 0])

    def test_inverse_roundtrip_and_midpoint(self):
        matrix = [[1, 1], [0, 1]]
        self.assertEqual(inverse_matrix(matrix)["matrix"], [[1, -1], [0, 1]])
        for progress, expected in [(0, [2, 1]), (0.25, [2.5, 1]), (0.5, [3, 1]), (0.75, [2.5, 1]), (1, [2, 1])]:
            scene = self.evaluate(matrix, [2, 1], progress, mode="inverse")["scene"]
            self.assertEqual(scene["transformed_vector"], expected)
            self.assertEqual(scene["journey"]["middle_vector"], [3, 1])
            self.assertEqual(scene["journey"]["restoration_error"], 0)

    def test_singular_inverse_is_a_valid_forward_scene(self):
        for matrix in [[[1, 0], [0, 0]], [[0, 0], [0, 0]]]:
            result = self.evaluate(matrix, mode="inverse")
            self.assertTrue(result["ok"])
            self.assertFalse(result["scene"]["journey"]["available"])
            self.assertIsNone(result["scene"]["journey"]["matrix"])
            self.assertIn("不可逆", result["scene"]["journey"]["message"])

    def test_inverse_scaling_and_precision_boundaries(self):
        information = inverse_matrix([[1, 0], [0, 1e-14]])
        self.assertTrue(information["available"])
        self.assertTrue(information["near_singular"])
        tiny = inverse_matrix([[1e-200, 0], [0, 1e-200]])
        self.assertTrue(tiny["available"])
        self.assertFalse(tiny["near_singular"])
        overflow = self.evaluate([[1e-320, 0], [0, 1]], mode="inverse")
        self.assertTrue(overflow["ok"])
        self.assertFalse(overflow["scene"]["journey"]["available"])
        self.assertEqual(overflow["scene"]["journey"]["rank"], 2)
        self.assertIn("数学上可逆", overflow["scene"]["journey"]["message"])

    def test_composition_rejects_invalid_b_and_order(self):
        self.assertFalse(self.evaluate(mode="compose", composition={"matrix_b": [["", 0], [0, 1]], "order": "AB"})["ok"])
        self.assertFalse(self.evaluate(mode="compose", composition={"matrix_b": [[1, 0], [0, 1]], "order": "AA"})["ok"])
        for progress in [-1, 2]:
            self.assertFalse(self.evaluate(mode="inverse", progress=progress)["ok"])

    def test_seeded_inverse_products_approximate_identity(self):
        generator = random.Random(2027)
        count = 0
        for _ in range(100):
            matrix = [[generator.randint(-6, 6) for _ in range(2)] for _ in range(2)]
            information = inverse_matrix(matrix)
            if not information["available"]:
                continue
            count += 1
            for product in [multiply_matrices(matrix, information["matrix"]), multiply_matrices(information["matrix"], matrix)]:
                for i, row in enumerate(product):
                    for j, value in enumerate(row):
                        self.assertAlmostEqual(value, int(i == j), delta=1e-12)
        self.assertGreater(count, 50)

    def basis(self, p=None, q=None, vector=None, matrix=None, **options):
        return self.evaluate(matrix, vector, mode="basis", basis_change={"p": [1, 0] if p is None else p, "q": [0, 1] if q is None else q, **options})

    def test_basis_presets_change_coordinates_but_preserve_vector(self):
        for preset, expected in [("standard", [2, 1]), ("oblique", [1.5, 0.5]), ("skew", [1, 1]), ("scaled", [1, 2])]:
            with self.subTest(preset=preset):
                result = self.basis(preset=preset)
                self.assertTrue(result["ok"])
                self.assertEqual(result["scene"]["vector"], [2, 1])
                self.assertEqual(result["scene"]["basis_change"]["coordinates"], expected)

    def test_new_coordinate_edit_moves_the_geometric_vector(self):
        result = self.basis(preset="oblique", coordinates=[2, -1])
        change = result["scene"]["basis_change"]
        self.assertEqual(result["scene"]["vector"], [1, 3])
        self.assertEqual(change["coordinates"], [2, -1])
        self.assertEqual(change["components"], [[2, 2], [-1, 1]])
        self.assertEqual(change["reconstruction_error"], 0)

    def test_eigenvector_basis_diagonalizes_the_same_map(self):
        result = self.basis(matrix=[[1.5, 0.5], [0.5, 1.5]], preset="oblique")
        comparison = result["scene"]["basis_change"]["comparison"]
        self.assertTrue(comparison["available"])
        self.assertEqual(comparison["matrix"], [[2, 0], [0, 1]])
        self.assertEqual(comparison["transformed_vector"], [3.5, 2.5])
        self.assertEqual(comparison["coordinates"], [3, 0.5])

    def test_nonorthogonal_basis_represents_a_general_map(self):
        result = self.basis(matrix=[[2, 0], [0, 3]], preset="skew")
        comparison = result["scene"]["basis_change"]["comparison"]
        self.assertEqual(comparison["matrix"], [[2, -1], [0, 3]])
        self.assertEqual(comparison["coordinates"], [1, 3])
        self.assertEqual(result["scene"]["vector"], [2, 1])

    def test_dependent_basis_distinguishes_nonunique_and_missing_coordinates(self):
        for vector, representable in [([2, 0], True), ([2, 1], False), ([0, 0], True)]:
            result = self.basis([1, 0], [2, 0], vector)
            self.assertTrue(result["ok"])
            change = result["scene"]["basis_change"]
            self.assertFalse(change["available"])
            self.assertIsNone(change["coordinates"])
            self.assertEqual(change["representable"], representable)
            self.assertEqual(result["scene"]["vector"], vector)
        self.assertTrue(self.basis([0, 0], [0, 0], [0, 0])["scene"]["basis_change"]["representable"])
        self.assertFalse(self.basis([0, 0], [0, 0], [1, 0])["scene"]["basis_change"]["representable"])

    def test_invalid_map_does_not_block_basis_coordinates(self):
        result = self.basis(matrix=[["", 0], [0, 1]], preset="oblique")
        self.assertTrue(result["ok"])
        change = result["scene"]["basis_change"]
        self.assertTrue(change["available"])
        self.assertEqual(change["coordinates"], [1.5, 0.5])
        self.assertFalse(change["comparison"]["available"])
        self.assertIn("请填写", change["comparison"]["message"])
        zero = self.basis(matrix=[[0, 0], [0, 0]], preset="oblique")
        self.assertEqual(zero["scene"]["basis_change"]["comparison"]["matrix"], [[0, 0], [0, 0]])

    def test_basis_input_validation_and_precision_boundaries(self):
        self.assertFalse(self.basis(p=["", 0])["ok"])
        self.assertFalse(self.basis(coordinates=["-", 1])["ok"])
        self.assertFalse(self.basis([1, 0], [2, 0], coordinates=[1, 1])["ok"])
        self.assertFalse(self.basis(preset="missing")["ok"])
        near = self.basis([1, 0], [1, 1e-14])["scene"]["basis_change"]
        self.assertTrue(near["available"])
        self.assertTrue(near["near_singular"])
        tiny = self.basis([1e-200, 0], [0, 1e-200])["scene"]["basis_change"]
        self.assertTrue(tiny["available"])
        overflow = self.basis([1e-320, 0], [0, 1])["scene"]["basis_change"]
        self.assertFalse(overflow["available"])
        self.assertEqual(overflow["rank"], 2)

    def test_seeded_basis_changes_preserve_vectors_and_maps(self):
        generator = random.Random(2028)
        count = 0
        for _ in range(100):
            p = [generator.randint(-4, 4) for _ in range(2)]
            q = [generator.randint(-4, 4) for _ in range(2)]
            matrix = [[generator.randint(-4, 4) for _ in range(2)] for _ in range(2)]
            result = self.basis(p, q, [2, -3], matrix)
            self.assertTrue(result["ok"])
            change = result["scene"]["basis_change"]
            if not change["available"]:
                continue
            count += 1
            reconstructed = core.transform_vector(change["matrix"], change["coordinates"])
            for actual, expected in zip(reconstructed, [2, -3]):
                self.assertAlmostEqual(actual, expected, delta=1e-11)
            comparison = change["comparison"]
            coordinate_result = core.transform_vector(comparison["matrix"], change["coordinates"])
            for actual, expected in zip(coordinate_result, comparison["coordinates"]):
                self.assertAlmostEqual(actual, expected, delta=1e-10)
        self.assertGreater(count, 50)


if __name__ == "__main__":
    unittest.main()
