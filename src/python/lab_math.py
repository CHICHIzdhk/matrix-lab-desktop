import math
from decimal import Decimal, localcontext
from fractions import Fraction


def exact_entries(matrix):
    return [Fraction(value) for row in matrix for value in row]


def multiply_matrices(left, right):
    result = [[sum(left[i][k] * right[k][j] for k in range(2)) for j in range(2)] for i in range(2)]
    if any(not math.isfinite(value) for row in result for value in row):
        raise ValueError("矩阵乘积超出浮点范围，请减小数值。")
    return result


def interpolate_matrix(matrix, progress):
    return [[(1 - progress) * int(i == j) + progress * value for j, value in enumerate(row)] for i, row in enumerate(matrix)]


def inverse_matrix(matrix):
    a, b, c, d = exact_entries(matrix)
    determinant = a * d - b * c
    summary = matrix_summary(matrix)
    if not determinant:
        return {"available": False, "matrix": None, "message": "A 不可逆：变换已丢失位置信息，不能唯一恢复原向量。", "near_singular": False, "rank": summary["rank"]}
    try:
        inverse = [[float(d / determinant), float(-b / determinant)], [float(-c / determinant), float(a / determinant)]]
        if any(not math.isfinite(value) for row in inverse for value in row):
            raise OverflowError
    except OverflowError:
        return {"available": False, "matrix": None, "message": "A 在数学上可逆，但逆矩阵超出当前浮点范围，无法播放恢复过程。", "near_singular": summary["near_singular"], "rank": 2}
    return {"available": True, "matrix": inverse, "message": "先应用 A，再应用 A⁻¹，可以恢复原向量；显示结果受浮点舍入影响。", "near_singular": summary["near_singular"], "rank": 2}


def fraction_text(value):
    with localcontext() as context:
        context.prec = 6
        return format(Decimal(value.numerator) / Decimal(value.denominator), ".5g")


def matrix_summary(matrix):
    a, b, c, d = exact_entries(matrix)
    determinant = a * d - b * c
    scale = max(abs(a), abs(b), abs(c), abs(d))
    rank = 2 if determinant else int(bool(scale))
    try:
        value = float(determinant)
        if not math.isfinite(value) or (value == 0 and determinant):
            value = None
    except OverflowError:
        value = None
    near_singular = bool(determinant and abs(determinant / (scale * scale)) < Fraction(1, 10**10))
    return {
        "determinant": value,
        "determinant_text": fraction_text(determinant),
        "area_text": fraction_text(abs(determinant)),
        "sign": (determinant > 0) - (determinant < 0),
        "rank": rank,
        "invertible": rank == 2,
        "near_singular": near_singular,
        "dimension_text": ["平面被压成一个点，所有向量都映到原点。", "平面被压到一条过原点的直线上，部分位置信息丢失。", "平面仍为二维，变换可以唯一恢复原来的点。"][rank],
    }


def eigen_effect(value):
    if value == 0:
        return "压到零，变换后不再有方向"
    if value < 0:
        return "沿同一直线反向，长度乘以 |λ|"
    return "保持朝向，长度乘以 λ"


def real_eigenvectors(matrix, vector):
    a, b, c, d = exact_entries(matrix)
    determinant = a * d - b * c
    trace = a + d
    discriminant = (a - d) ** 2 + 4 * b * c
    if b == 0 and c == 0 and a == d:
        value = float(a)
        result = {"kind": "all", "pairs": [{"value": value, "direction": None, "multiplicity": 2, "effect": eigen_effect(value)}], "message": "任意非零向量都是特征向量，整个平面中的每条过原点直线都不变。"}
    elif discriminant < 0:
        result = {"kind": "none", "pairs": [], "message": "没有实特征值，也没有实特征方向。复特征值不在这个实平面画布中展示。"}
    else:
        scale = max(abs(value) for row in matrix for value in row)
        normalized = [[value / scale for value in row] for row in matrix]
        root = math.sqrt(float(discriminant / Fraction(scale) ** 2))
        normalized_trace = float(trace / Fraction(scale))
        if discriminant == 0:
            values = [float(trace / 2)]
        else:
            q = (normalized_trace + math.copysign(root, normalized_trace)) / 2
            first = q * scale
            if root == 0 or first == 0 or not math.isfinite(first):
                return {"kind": "unresolved", "pairs": [], "message": "实特征值过于接近或超出浮点范围，当前精度不足以可靠绘制特征方向。", "selected": "请尝试调整矩阵的数值尺度。"}
            try:
                second = float(determinant / Fraction(first))
            except OverflowError:
                second = math.inf
            if not math.isfinite(second) or (second == 0 and determinant) or first == second:
                return {"kind": "unresolved", "pairs": [], "message": "当前浮点精度不足以区分这些实特征值。", "selected": "请尝试调整矩阵的数值尺度。"}
            values = sorted([first, second], reverse=True)
        pairs = []
        for value in values:
            rows = [[normalized[0][0] - value / scale, normalized[0][1]], [normalized[1][0], normalized[1][1] - value / scale]]
            row = max(rows, key=lambda item: math.hypot(*item))
            length = math.hypot(*row)
            if not length:
                return {"kind": "unresolved", "pairs": [], "message": "特征方向无法在当前精度下可靠区分。", "selected": "请尝试调整矩阵。"}
            direction = [-row[1] / length, row[0] / length]
            if direction[0] < 0 or (direction[0] == 0 and direction[1] < 0):
                direction = [-item for item in direction]
            residual = math.hypot(*[sum(normalized[i][j] * direction[j] for j in range(2)) - value / scale * direction[i] for i in range(2)])
            if residual > 1e-8:
                return {"kind": "unresolved", "pairs": [], "message": "特征方向的数值误差过大，暂不绘制。", "selected": "请尝试调整矩阵的数值尺度。"}
            pairs.append({"value": value, "direction": direction, "multiplicity": 2 if discriminant == 0 else 1, "effect": eigen_effect(value)})
        result = {"kind": "real", "pairs": pairs, "message": "一个重特征值，只有一条独立特征方向。" if discriminant == 0 else "两条实特征方向；虚线表示经过原点的不变直线。"}
    if not any(vector):
        result["selected"] = "零向量不能作为特征向量。"
    elif result["kind"] == "all":
        result["selected"] = "当前非零 v 也是特征向量：" + result["pairs"][0]["effect"] + "。"
    else:
        magnitude = max(map(abs, vector))
        direction = [value / magnitude for value in vector]
        match = next((pair for pair in result["pairs"] if abs(direction[0] * pair["direction"][1] - direction[1] * pair["direction"][0]) <= 1e-6), None)
        result["selected"] = "当前 v 接近特征方向：" + match["effect"] + "。" if match else "当前 v 不在显示的实特征方向上；可以拖动端点或点击“沿此方向”。"
        if result["kind"] == "none":
            result["selected"] = "当前变换没有实特征方向，拖动 v 也不会找到这样的非零向量。"
    return result


def finite_output(value):
    try:
        result = float(value)
    except OverflowError:
        raise ValueError("计算结果超出当前浮点范围，请减小数值。") from None
    if not math.isfinite(result):
        raise ValueError("计算结果超出当前浮点范围，请减小数值。")
    return result


def orthogonal_projection(vector, direction):
    v = [Fraction(str(value)) for value in vector]
    d = [Fraction(str(value)) for value in direction]
    denominator = sum(value * value for value in d)
    if not denominator:
        return {"available": False, "message": "方向向量 d 不能为零。请拖动紫色端点或输入一个非零方向。"}
    coefficient = sum(x * y for x, y in zip(v, d)) / denominator
    projected = [coefficient * value for value in d]
    residual = [x - y for x, y in zip(v, projected)]
    matrix = [[finite_output(x * y / denominator) for y in d] for x in d]
    numeric_residual = [finite_output(value) for value in residual]
    length = math.hypot(*numeric_residual)
    if not math.isfinite(length):
        raise ValueError("残差长度超出当前浮点范围，请减小数值。")
    magnitude = max(abs(value) for value in d)
    return {
        "available": True,
        "projected": [finite_output(value) for value in projected],
        "residual": numeric_residual,
        "distance": length,
        "coefficient_text": fraction_text(coefficient),
        "matrix": matrix,
        "line_direction": [finite_output(value / magnitude) for value in d],
        "orthogonality": fraction_text(sum(x * y for x, y in zip(residual, d))),
        "message": "投影点是直线上距离 v 最近的点；残差 e = v − proj(v) 与方向 d 垂直。",
    }


def fit_line(points):
    values = [[Fraction(str(value)) for value in point] for point in points]
    count = len(values)
    mean_x = sum(x for x, _ in values) / count
    mean_y = sum(y for _, y in values) / count
    xx = sum((x - mean_x) ** 2 for x, _ in values)
    xy = sum((x - mean_x) * (y - mean_y) for x, y in values)
    slope = xy / xx if xx else Fraction(0)
    intercept = mean_y - slope * mean_x
    predicted = [slope * x + intercept for x, _ in values]
    residuals = [y - estimate for (_, y), estimate in zip(values, predicted)]
    sse = sum(value * value for value in residuals)
    total = sum((y - mean_y) ** 2 for _, y in values)
    numeric_sse = None
    try:
        numeric_sse = finite_output(sse)
    except ValueError:
        pass
    line_scale = max(abs(slope), Fraction(1), abs(intercept))
    return {
        "points": points,
        "slope": finite_output(slope),
        "intercept": finite_output(intercept),
        "predicted": [finite_output(value) for value in predicted],
        "residuals": [finite_output(value) for value in residuals],
        "sse": numeric_sse,
        "sse_text": fraction_text(sse),
        "r_squared": finite_output(1 - sse / total) if total else None,
        "rank": 2 if xx else 1,
        "unique": bool(xx),
        "normal_residual": [finite_output(sum(residuals)), finite_output(sum(x * residual for (x, _), residual in zip(values, residuals)))],
        "line_equation": [finite_output(-slope / line_scale), finite_output(1 / line_scale), finite_output(intercept / line_scale)],
        "message": "拟合直线使竖直残差的平方和最小。" if xx else "所有点的 x 相同，斜率与截距不能唯一确定。显示 m=0、b=平均 y 的一个最优解；任意满足 m·x₀+b=平均 y 的直线都同样最优。",
    }
