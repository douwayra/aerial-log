function normalizeFloat32(value, name) {
    if (!Number.isFinite(value)) {
        throw new Error(`Parameter "${name}" has a non-finite value.`);
    }
    const normalized = Math.fround(value);
    if (!Number.isFinite(normalized)) {
        throw new Error(`Parameter "${name}" is outside the float32 range.`);
    }
    return normalized;
}
function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
export function matchesParameterExclusion(name, exclusions) {
    for (const exclusion of exclusions) {
        for (const pattern of exclusion.patterns) {
            const expression = new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`, "i");
            if (expression.test(name))
                return exclusion.reason;
        }
    }
    return null;
}
function matchesReference(actual, reference, name) {
    if (reference.mode === "ignore")
        return true;
    const normalizedActual = normalizeFloat32(actual, name);
    if (reference.mode === "exact") {
        return normalizedActual === normalizeFloat32(reference.value, name);
    }
    if (reference.mode === "list") {
        return reference.values.some((value) => normalizedActual === normalizeFloat32(value, name));
    }
    const expected = normalizeFloat32(reference.value, name);
    const tolerance = typeof reference.tol === "number"
        ? reference.tol
        : Math.abs(expected) * reference.tol.relativePercent / 100;
    return Math.abs(normalizedActual - expected) <= tolerance;
}
export function compareParameters(actual, references, exclusions = []) {
    return Object.keys(references).sort().map((name) => {
        const expected = references[name];
        const excludedReason = matchesParameterExclusion(name, exclusions);
        if (expected.mode === "ignore" || excludedReason) {
            return {
                name,
                expected,
                actual: Object.hasOwn(actual, name) ? actual[name] : null,
                status: "IGNORED",
                reason: excludedReason ?? "ignored by profile"
            };
        }
        if (!Object.hasOwn(actual, name)) {
            return { name, expected, actual: null, status: "MISSING" };
        }
        const value = actual[name];
        return {
            name,
            expected,
            actual: value,
            status: matchesReference(value, expected, name) ? "MATCH" : "MISMATCH"
        };
    });
}
//# sourceMappingURL=parameter-comparator.js.map