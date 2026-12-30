import json
import math
import re
from fractions import Fraction

from lab_math import interpolate_matrix, inverse_matrix, matrix_summary, multiply_matrices, real_eigenvectors, orthogonal_projection, fit_line


PRESETS = {
    "identity": {
        "matrix": [[1, 0], [0, 1]],
        "description": "恒等变换保留每个点的位置，两个基向量保持不变。",
    },
    "rotation": {
        "matrix": [[math.sqrt(3) / 2, -0.5], [0.5, math.sqrt(3) / 2]],
        "description": "平面绕原点逆时针旋转 30°，长度与面积保持不变。",
    },
    "scale": {
        "matrix": [[1.5, 0], [0, 0.75]],
        "description": "水平方向伸长至 1.5 倍，竖直方向缩短至 0.75 倍。",
    },
    "shear": {
        "matrix": [[1, 0.75], [0, 1]],
        "description": "每个点沿水平方向移动，移动量与它的纵坐标成正比。",
    },
    "reflection": {"matrix": [[-1, 0], [0, 1]], "description": "关于竖轴反射，有向面积变号。负特征值对应反向。"},
    "projection": {"matrix": [[1, 0], [0, 0]], "description": "投影到横轴，平面失去一个维度。纵轴向量被压到零。"},
    "zero": {"matrix": [[0, 0], [0, 0]], "description": "零矩阵将所有点压到原点，任意非零向量都是零特征值的特征向量。"},
    "oblique_scale": {
        "matrix": [[1.5, 0.5], [0.5, 1.5]],
        "description": "沿斜线 y = x 伸长到 2 倍，沿斜线 y = −x 保持不变。两条特征直线都不在数轴上。",
    },
    "oblique_reflection": {
        "matrix": [[0, 1], [1, 0]],
        "description": "关于斜线 y = x 反射。该方向保持不变，垂直的斜线 y = −x 上的向量反向。",
    },
    "oblique_axes": {
        "matrix": [[1.5, -0.5], [1, 0]],
        "description": "斜线 y = x 上的向量保持不变，斜线 y = 2x 上的向量缩短到一半。两条特征直线不互相垂直。",
    },
}

BASIS_PRESETS = {
    "standard": {"p": [1, 0], "q": [0, 1]},
    "oblique": {"p": [1, 1], "q": [1, -1]},
    "skew": {"p": [1, 0], "q": [1, 1]},
    "scaled": {"p": [2, 0], "q": [0, 0.5]},
}


def transform_vector(matrix, vector):
    return [sum(row[i] * vector[i] for i in range(2)) for row in matrix]


def finite_number(value, label):
    if isinstance(value, bool):
        raise ValueError(f"{label}需要填写有限数值。")
    if isinstance(value, str):
        value = value.strip()
        if not value:
            raise ValueError(f"请填写{label}。")
        if not re.fullmatch(r"[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", value):
            raise ValueError(f"{label}需要填写数字，可使用小数或科学计数法。")
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{label}需要填写有限数值。") from None
    if not math.isfinite(result):
        raise ValueError(f"{label}需要填写有限数值。")
    return result


def parse_vector(values, name="向量", axes=("x", "y")):
    if not isinstance(values, list) or len(values) != 2:
        raise ValueError("向量需要包含两个坐标。")
    return [finite_number(value, f"{name} {axis}") for value, axis in zip(values, axes)]


def parse_matrix(values, name="矩阵"):
    if not isinstance(values, list) or len(values) != 2:
        raise ValueError("矩阵需要包含两行两列。")
    if any(not isinstance(row, list) or len(row) != 2 for row in values):
        raise ValueError("矩阵需要包含两行两列。")
    return [
        [finite_number(value, f"{name}第 {i + 1} 行第 {j + 1} 列") for j, value in enumerate(row)]
        for i, row in enumerate(values)
    ]


def build_scene(matrix, vector, progress=1, description="", grid_step=1, applied_matrix=None):
    matrix = parse_matrix(matrix)
    vector = parse_vector(vector)
    progress = finite_number(progress, "变换进度")
    grid_step = finite_number(grid_step, "网格间隔")
    if not 0 <= progress <= 1:
        raise ValueError("变换进度需要在 0 到 1 之间。")
    if grid_step <= 0:
        raise ValueError("网格间隔需要大于零。")
    applied = parse_matrix(applied_matrix) if applied_matrix is not None else interpolate_matrix(matrix, progress)
    grid = []
    for coordinate in range(-12, 13):
        grid.append([
            transform_vector(applied, [coordinate * grid_step, -12 * grid_step]),
            transform_vector(applied, [coordinate * grid_step, 12 * grid_step]),
        ])
        grid.append([
            transform_vector(applied, [-12 * grid_step, coordinate * grid_step]),
            transform_vector(applied, [12 * grid_step, coordinate * grid_step]),
        ])
    return {
        "matrix": applied,
        "target_matrix": matrix,
        "vector": vector,
        "transformed_vector": transform_vector(applied, vector),
        "target_vector": transform_vector(matrix, vector),
        "basis": [transform_vector(applied, [1, 0]), transform_vector(applied, [0, 1])],
        "grid": grid,
        "progress": progress,
        "grid_step": grid_step,
        "description": description or "矩阵的两列分别决定两个基向量的新位置；原向量 v 随平面一起变换。",
    }


def combination_scene(values):
    u = parse_vector(values["u"], "向量 u")
    w = parse_vector(values["w"], "向量 w")
    alpha = finite_number(values["alpha"], "系数 α")
    beta = finite_number(values["beta"], "系数 β")
    first = [alpha * value for value in u]
    second = [beta * value for value in w]
    return {
        "u": u,
        "w": w,
        "alpha": alpha,
        "beta": beta,
        "first": first,
        "second": second,
        "result": [x + y for x, y in zip(first, second)],
        "span": matrix_summary([[u[0], w[0]], [u[1], w[1]]]),
    }


def basis_scene(matrix, vector, progress, grid_step, options):
    preset = options.get("preset")
    if preset and preset not in BASIS_PRESETS:
        raise ValueError("未找到对应的基预设。")
    definition = BASIS_PRESETS[preset] if preset else options
    p = parse_vector(definition["p"], "基向量 p")
    q = parse_vector(definition["q"], "基向量 q")
    basis_matrix = [[p[0], q[0]], [p[1], q[1]]]
    information = inverse_matrix(basis_matrix)
    vector = parse_vector(vector)
    requested_coordinates = options.get("coordinates")
    if requested_coordinates is not None:
        coordinates = parse_vector(requested_coordinates, "新坐标", ("c₁", "c₂"))
        if not information["available"]:
            raise ValueError("请先选择能在当前精度下换算坐标的有效基。")
        vector = parse_vector(transform_vector(basis_matrix, coordinates))
    scene = build_scene([[1, 0], [0, 1]], vector, progress, grid_step=grid_step)
    scene["grid"] = build_scene(basis_matrix, [0, 0], 1, grid_step=grid_step)["grid"]
    change = {
        "p": p, "q": q, "matrix": basis_matrix,
        "available": information["available"],
        "rank": information["rank"],
        "near_singular": information["near_singular"],
        "coordinates": None, "components": None, "reconstruction_error": None,
    }
    if information["available"]:
        coordinates = parse_vector(requested_coordinates, "新坐标", ("c₁", "c₂")) if requested_coordinates is not None else transform_vector(information["matrix"], vector)
        components = [[coordinates[0] * value for value in p], [coordinates[1] * value for value in q]]
        if all(math.isfinite(value) for value in coordinates + components[0] + components[1]):
            change.update({"coordinates": coordinates, "components": components, "reconstruction_error": math.hypot(*[x + y - original for x, y, original in zip(*components, vector)])})
            change["message"] = "p、q 组成平面的一组基。拖动它们时，橙色向量 v 的几何位置保持不变，新坐标随之变化。"
        else:
            change["available"] = False
            change["message"] = "这组向量在数学上可以作为基，但坐标或分解结果超出当前浮点范围。"
    elif information["rank"] < 2:
        source = p if any(p) else q
        representable = not any(vector) if not any(source) else matrix_summary([[source[0], vector[0]], [source[1], vector[1]]])["rank"] < 2
        change["representable"] = representable
        change["message"] = "p、q 线性相关，不能作为平面的基。" + ("当前向量可以表示，但坐标不唯一。" if representable else "当前向量不在它们张成的空间内，无法表示。")
    else:
        change["message"] = "这组向量在数学上可以作为基，但逆矩阵超出当前浮点范围，无法可靠换算坐标。"
    comparison = {"available": False, "message": "请先选择可换算坐标的有效基。"}
    try:
        matrix = parse_matrix(matrix)
        scene["input_matrix"] = matrix
        if change["available"]:
            representation = multiply_matrices(information["matrix"], multiply_matrices(matrix, basis_matrix))
            transformed = transform_vector(matrix, vector)
            transformed_coordinates = transform_vector(information["matrix"], transformed)
            if not all(math.isfinite(value) for value in transformed + transformed_coordinates):
                raise ValueError("变换结果超出当前浮点范围。")
            comparison = {"available": True, "matrix": representation, "transformed_vector": transformed, "coordinates": transformed_coordinates, "message": "A 与 Aₚ 表示同一个线性变换，作用对象分别是标准坐标与新基坐标。"}
    except ValueError as error:
        comparison["message"] = str(error)
    change["comparison"] = comparison
    scene["basis_change"] = change
    scene["description"] = change["message"]
    return scene


def journey_scene(first, second, vector, progress, grid_step, first_name, second_name):
    progress = finite_number(progress, "变换进度")
    if not 0 <= progress <= 1:
        raise ValueError("变换进度需要在 0 到 1 之间。")
    vector = parse_vector(vector)
    target = multiply_matrices(second, first)
    middle = transform_vector(first, vector)
    final = transform_vector(second, middle)
    if progress <= 0.5:
        partial = interpolate_matrix(first, progress * 2)
        applied = partial
        current = transform_vector(partial, vector)
        stage = f"第 1 步：应用 {first_name}"
    else:
        partial = interpolate_matrix(second, (progress - 0.5) * 2)
        applied = multiply_matrices(partial, first)
        current = transform_vector(partial, middle)
        stage = f"第 2 步：应用 {second_name}"
    if progress == 0:
        prefix = "I"
    elif progress == 0.5:
        prefix = first_name
        stage = f"第一步完成：{first_name}v"
    elif progress == 1:
        prefix = second_name + first_name
        stage = "两步变换完成"
    else:
        prefix = "M(t)"
    scene = build_scene(target, vector, progress, grid_step=grid_step, applied_matrix=applied)
    scene.update({"target_vector": final, "transformed_vector": current, "current_prefix": prefix})
    scene["journey"] = {
        "available": True,
        "first_matrix": first,
        "second_matrix": second,
        "middle_vector": middle,
        "final_vector": final,
        "first_name": first_name,
        "second_name": second_name,
        "stage": stage,
    }
    return scene


def composition_scene(matrix, vector, progress, grid_step, options):
    matrix = parse_matrix(matrix)
    other = parse_matrix(options["matrix_b"], "矩阵 B ")
    order = options.get("order", "AB")
    if order not in ["AB", "BA"]:
        raise ValueError("复合顺序需要为 AB 或 BA。")
    first, second = (other, matrix) if order == "AB" else (matrix, other)
    first_name, second_name = ("B", "A") if order == "AB" else ("A", "B")
    scene = journey_scene(first, second, vector, progress, grid_step, first_name, second_name)
    alternative = multiply_matrices(first, second)
    scene["input_matrix"] = matrix
    scene["journey"].update({
        "kind": "compose", "order": order,
        "alternative_matrix": alternative,
        "alternative_vector": transform_vector(first, transform_vector(second, scene["vector"])),
        "alternative_order": "BA" if order == "AB" else "AB",
        "same_product": scene["target_matrix"] == alternative,
    })
    scene["description"] = f"先应用 {first_name}，再应用 {second_name}，总矩阵为 {order}。右边的矩阵先作用于列向量。"
    return scene


def inverse_scene(matrix, vector, progress, grid_step):
    progress = finite_number(progress, "变换进度")
    if not 0 <= progress <= 1:
        raise ValueError("变换进度需要在 0 到 1 之间。")
    matrix = parse_matrix(matrix)
    information = inverse_matrix(matrix)
    if not information["available"]:
        scene = build_scene(matrix, vector, 1, description=information["message"], grid_step=grid_step)
        scene["current_prefix"] = "A"
        scene["journey"] = {"kind": "inverse", **information, "stage": "无法逆向恢复，仅显示 Av", "middle_vector": scene["transformed_vector"], "first_name": "A"}
    else:
        scene = journey_scene(matrix, information["matrix"], vector, progress, grid_step, "A", "A⁻¹")
        scene["journey"].update({"kind": "inverse", "inverse": information, "restoration_error": math.hypot(*[x - y for x, y in zip(scene["journey"]["final_vector"], scene["vector"])])})
        scene["description"] = information["message"]
    scene["input_matrix"] = matrix
    return scene



def system_scene(options, grid_step):
    matrix = parse_matrix(options["matrix"], "方程系数")
    rhs = parse_vector(options["rhs"], "右端", ("b₁", "b₂"))
    rows = [[Fraction(str(entry)) for entry in row + [value]] for row, value in zip(matrix, rhs)]
    steps = []

    def text(value):
        return str(value.numerator) if value.denominator == 1 else str(value)

    def record(operation):
        equations = []
        for a, b, c in rows:
            scale = max(abs(a), abs(b), abs(c)) or Fraction(1)
            equations.append([float(value / scale) for value in [a, b, c]])
        steps.append({"operation": operation, "entries": [[text(value) for value in row] for row in rows], "equations": equations})

    record("原始增广矩阵")
    pivot_row = 0
    pivots = []
    for column in range(2):
        candidates = [i for i in range(pivot_row, 2) if rows[i][column]]
        if not candidates:
            continue
        chosen = max(candidates, key=lambda i: abs(rows[i][column]))
        if chosen != pivot_row:
            rows[chosen], rows[pivot_row] = rows[pivot_row], rows[chosen]
            record(f"R{pivot_row + 1} ↔ R{chosen + 1}")
        pivot = rows[pivot_row][column]
        if pivot != 1:
            rows[pivot_row] = [value / pivot for value in rows[pivot_row]]
            record(f"R{pivot_row + 1} ← R{pivot_row + 1} ÷ ({text(pivot)})")
        for i in range(2):
            if i == pivot_row or not rows[i][column]:
                continue
            factor = rows[i][column]
            rows[i] = [value - factor * reference for value, reference in zip(rows[i], rows[pivot_row])]
            record(f"R{i + 1} ← R{i + 1} − ({text(factor)})R{pivot_row + 1}")
        pivots.append(column)
        pivot_row += 1
        if pivot_row == 2:
            break
    inconsistent = any(not any(row[:2]) and row[2] for row in rows)
    rank = len(pivots)
    kind = "none" if inconsistent else "unique" if rank == 2 else "infinite"
    solution = [Fraction(0), Fraction(0)]
    for i, column in enumerate(pivots):
        solution[column] = rows[i][2]
    numeric = None
    if kind != "none":
        try:
            numeric = [float(value) for value in solution]
            if not all(math.isfinite(value) for value in numeric):
                numeric = None
        except OverflowError:
            pass
    free = next((column for column in range(2) if column not in pivots), None)
    direction = None
    if kind == "infinite" and rank == 1:
        direction = [Fraction(0), Fraction(0)]
        direction[free] = Fraction(1)
        direction[pivots[0]] = -rows[0][free]
    messages = {"unique": "两条约束只有一个公共点，方程组有唯一解。", "none": "出现 0 = 非零数的矛盾，方程组无解。", "infinite": "约束不足以确定唯一点，方程组有无穷多解。"}
    scene = build_scene([[1, 0], [0, 1]], [0, 0], grid_step=grid_step)
    scene["system"] = {"steps": steps, "kind": kind, "rank": rank, "augmented_rank": rank + int(bool(inconsistent)), "solution": numeric, "solution_text": [text(value) for value in solution] if kind != "none" else None, "direction_text": [text(value) for value in direction] if direction else None, "message": messages[kind]}
    return scene


def projection_scene(options, grid_step):
    vector = parse_vector(options["vector"], "待投影向量 v")
    direction = parse_vector(options["direction"], "投影方向 d")
    scene = build_scene([[1, 0], [0, 1]], [0, 0], grid_step=grid_step)
    scene["projection"] = {"vector": vector, "direction": direction, **orthogonal_projection(vector, direction)}
    return scene


def least_squares_scene(options, grid_step):
    points = options["points"]
    if not isinstance(points, list) or not 2 <= len(points) <= 12:
        raise ValueError("拟合需要 2 到 12 个数据点。")
    points = [parse_vector(point, f"数据点 {i + 1}") for i, point in enumerate(points)]
    scene = build_scene([[1, 0], [0, 1]], [0, 0], grid_step=grid_step)
    scene["fit"] = fit_line(points)
    return scene


def make_scene(preset_name):
    preset = PRESETS[preset_name]
    return {**build_scene(preset["matrix"], [2, 1], description=preset["description"]), "preset": preset_name}


def scene_json(preset_name):
    return json.dumps(make_scene(preset_name), ensure_ascii=False, allow_nan=False)


def evaluate_json(payload):
    try:
        request = json.loads(payload)
        if not isinstance(request, dict):
            raise ValueError("请求需要包含矩阵和向量。")
        preset_name = request.get("preset")
        if preset_name and preset_name not in PRESETS:
            raise ValueError("未找到对应的变换预设。")
        preset = PRESETS[preset_name] if preset_name else None
        mode = request.get("mode", "transform")
        if mode not in ["transform", "combination", "area", "eigen", "compose", "inverse", "basis", "system", "projection", "least_squares"]:
            raise ValueError("未找到对应的实验。")
        combination = mode == "combination"
        matrix = [[1, 0], [0, 1]] if combination or mode in ["system", "projection", "least_squares"] else preset["matrix"] if preset else request["matrix"]
        progress = request.get("progress", 1)
        grid_step = request.get("grid_step", 1)
        if mode == "projection":
            scene = projection_scene(request["projection"], grid_step)
        elif mode == "least_squares":
            scene = least_squares_scene(request["fit"], grid_step)
        elif mode == "system":
            scene = system_scene(request["system"], grid_step)
        elif mode == "compose":
            scene = composition_scene(matrix, request["vector"], progress, grid_step, request["composition"])
        elif mode == "inverse":
            scene = inverse_scene(matrix, request["vector"], progress, grid_step)
        elif mode == "basis":
            scene = basis_scene(matrix, request["vector"], progress, grid_step, request["basis_change"])
        else:
            scene = build_scene(matrix, [2, 1] if combination else request["vector"], progress, preset["description"] if preset else "", grid_step)
        scene["mode"] = mode
        if combination:
            scene["combination"] = combination_scene(request["combination"])
        if mode in ["area", "eigen"]:
            scene["analysis"] = matrix_summary(scene["matrix"])
            scene["square"] = [[0, 0], scene["basis"][0], transform_vector(scene["matrix"], [1, 1]), scene["basis"][1]]
        if mode == "eigen":
            scene["eigen"] = real_eigenvectors(scene["matrix"], scene["vector"])
        return json.dumps({"ok": True, "scene": scene}, ensure_ascii=False, allow_nan=False)
    except (ValueError, TypeError, KeyError, OverflowError) as error:
        message = str(error) if isinstance(error, ValueError) else "无法读取矩阵或向量，请检查输入。"
        if "Out of range float" in message:
            message = "数值过大，计算结果超出可表示范围，请减小数值。"
        return json.dumps({"ok": False, "error": message}, ensure_ascii=False)
