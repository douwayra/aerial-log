function tokenize(expression) {
    const tokens = [];
    let index = 0;
    while (index < expression.length) {
        if (/\s/.test(expression[index])) {
            index += 1;
            continue;
        }
        const remaining = expression.slice(index);
        const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(remaining);
        if (number) {
            const value = Number(number[0]);
            if (!Number.isFinite(value))
                throw new Error("Formula contains a non-finite number.");
            tokens.push({ kind: "number", value });
            index += number[0].length;
            continue;
        }
        const identifier = /^[A-Za-z_][A-Za-z0-9_]*/.exec(remaining);
        if (identifier) {
            tokens.push({ kind: "identifier", value: identifier[0] });
            index += identifier[0].length;
            continue;
        }
        const operator = expression[index];
        if (operator === "+" || operator === "-" || operator === "*" ||
            operator === "/" || operator === "(" || operator === ")") {
            tokens.push({ kind: "operator", value: operator });
            index += 1;
            continue;
        }
        throw new Error(`Formula contains an unsupported token at position ${index}.`);
    }
    if (tokens.length === 0)
        throw new Error("Formula must not be empty.");
    return tokens;
}
function parseExpression(tokens) {
    let position = 0;
    const peek = () => tokens[position];
    const consume = () => {
        const token = tokens[position];
        if (!token)
            throw new Error("Formula ended unexpectedly.");
        position += 1;
        return token;
    };
    const parsePrimary = () => {
        const token = consume();
        if (token.kind === "number")
            return token;
        if (token.kind === "identifier")
            return token;
        if (token.kind === "operator" && (token.value === "+" || token.value === "-")) {
            return { kind: "unary", operator: token.value, operand: parsePrimary() };
        }
        if (token.kind === "operator" && token.value === "(") {
            const expression = parseAdditive();
            const closing = consume();
            if (closing.kind !== "operator" || closing.value !== ")") {
                throw new Error("Formula has an unclosed parenthesis.");
            }
            return expression;
        }
        throw new Error("Formula expected a number, metric ID, or parenthesized expression.");
    };
    const parseMultiplicative = () => {
        let expression = parsePrimary();
        while (peek()?.kind === "operator" &&
            (peek().value === "*" || peek().value === "/")) {
            const operator = consume();
            if (operator.kind !== "operator" || (operator.value !== "*" && operator.value !== "/")) {
                throw new Error("Formula contains an invalid operator.");
            }
            expression = {
                kind: "binary",
                operator: operator.value,
                left: expression,
                right: parsePrimary()
            };
        }
        return expression;
    };
    const parseAdditive = () => {
        let expression = parseMultiplicative();
        while (peek()?.kind === "operator" &&
            (peek().value === "+" || peek().value === "-")) {
            const operator = consume();
            if (operator.kind !== "operator" || (operator.value !== "+" && operator.value !== "-")) {
                throw new Error("Formula contains an invalid operator.");
            }
            expression = {
                kind: "binary",
                operator: operator.value,
                left: expression,
                right: parseMultiplicative()
            };
        }
        return expression;
    };
    const result = parseAdditive();
    if (position !== tokens.length)
        throw new Error("Formula contains unexpected trailing input.");
    return result;
}
function dependencies(expression, output) {
    if (expression.kind === "identifier") {
        output.add(expression.value);
    }
    else if (expression.kind === "unary") {
        dependencies(expression.operand, output);
    }
    else if (expression.kind === "binary") {
        dependencies(expression.left, output);
        dependencies(expression.right, output);
    }
}
function combine(left, right, operator) {
    const roleAvailable = left.roleAvailable && right.roleAvailable;
    const nSamples = Math.min(left.nSamples, right.nSamples);
    if (left.value === null || right.value === null) {
        return { value: null, nSamples, roleAvailable };
    }
    if (operator === "/" && right.value === 0) {
        throw new Error("Formula divides by zero.");
    }
    const value = operator === "+"
        ? left.value + right.value
        : operator === "-"
            ? left.value - right.value
            : operator === "*"
                ? left.value * right.value
                : left.value / right.value;
    if (!Number.isFinite(value))
        throw new Error("Formula produced a non-finite value.");
    return { value, nSamples, roleAvailable };
}
export function getFormulaDependencies(expression) {
    const tree = parseExpression(tokenize(expression));
    const result = new Set();
    dependencies(tree, result);
    if (result.size === 0)
        throw new Error("Formula must reference at least one metric.");
    return [...result];
}
export function evaluateFormula(expression, resolveMetric) {
    const tree = parseExpression(tokenize(expression));
    const metricIds = new Set();
    dependencies(tree, metricIds);
    const evaluate = (node) => {
        if (node.kind === "number") {
            return {
                value: node.value,
                nSamples: Number.POSITIVE_INFINITY,
                roleAvailable: true
            };
        }
        if (node.kind === "identifier")
            return resolveMetric(node.value);
        if (node.kind === "unary") {
            const operand = evaluate(node.operand);
            return node.operator === "+"
                ? operand
                : { ...operand, value: operand.value === null ? null : -operand.value };
        }
        return combine(evaluate(node.left), evaluate(node.right), node.operator);
    };
    if (metricIds.size === 0)
        throw new Error("Formula must reference at least one metric.");
    const result = evaluate(tree);
    return {
        ...result,
        nSamples: Number.isFinite(result.nSamples) ? result.nSamples : 0
    };
}
//# sourceMappingURL=formula.js.map