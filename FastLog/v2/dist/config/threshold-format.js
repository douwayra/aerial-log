export function formatCriterionThreshold(criterion, unit = "") {
    const suffix = unit ? ` ${unit}` : "";
    if (criterion.min !== null && criterion.max !== null) {
        return `${criterion.min}<_<${criterion.max}${suffix}`;
    }
    if (criterion.min !== null) {
        return `>${criterion.min}${suffix}`;
    }
    if (criterion.max !== null) {
        return `<${criterion.max}${suffix}`;
    }
    return unit ? `libre (${unit})` : "libre";
}
//# sourceMappingURL=threshold-format.js.map