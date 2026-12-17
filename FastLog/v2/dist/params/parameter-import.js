function parseNumericValues(values, lineNumber) {
    if (values.length === 0) {
        throw new Error(`Line ${lineNumber}: parameter value is missing.`);
    }
    return values.map((value) => {
        const text = value.trim();
        if (!text)
            throw new Error(`Line ${lineNumber}: parameter value is missing.`);
        const parsed = Number(text);
        if (!Number.isFinite(parsed)) {
            throw new Error(`Line ${lineNumber}: "${value}" is not a finite numeric value.`);
        }
        return parsed;
    });
}
export function parseParameterFile(text, format) {
    const parameters = Object.create(null);
    for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
        const lineNumber = index + 1;
        const line = rawLine.trim();
        if (!line || line.startsWith("#") || line.startsWith("//"))
            continue;
        let name;
        let rawValues;
        if (format === "qgroundcontrol") {
            const columns = line.split(/[\t ]+/);
            if (columns.length < 4) {
                throw new Error(`Line ${lineNumber}: expected QGroundControl columns sysid, compid, name, value.`);
            }
            name = columns[2];
            rawValues = [columns[3]];
        }
        else {
            const columns = line.includes(",")
                ? line.split(",").map((column) => column.trim())
                : line.split(/\s+/);
            name = columns[0] ?? "";
            rawValues = columns.slice(1);
        }
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
            throw new Error(`Line ${lineNumber}: invalid parameter name "${name}".`);
        }
        if (Object.hasOwn(parameters, name)) {
            throw new Error(`Line ${lineNumber}: duplicate parameter "${name}".`);
        }
        parameters[name] = parseNumericValues(rawValues, lineNumber);
    }
    return parameters;
}
export function parseBinaryParameters(names, values) {
    if (names.length !== values.length) {
        throw new Error("PARM names and values have different lengths.");
    }
    const parameters = Object.create(null);
    for (let index = 0; index < names.length; index += 1) {
        const name = names[index];
        const value = values[index];
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
            throw new Error(`PARM contains an invalid parameter name "${name}".`);
        }
        if (!Number.isFinite(value)) {
            throw new Error(`PARM value for "${name}" is not finite.`);
        }
        parameters[name] = [value];
    }
    return parameters;
}
export function toParameterReferences(parameters) {
    const references = Object.create(null);
    for (const [name, values] of Object.entries(parameters)) {
        if (values.length === 0)
            throw new Error(`Parameter "${name}" has no values.`);
        references[name] = values.length === 1
            ? { mode: "exact", value: values[0] }
            : { mode: "list", values: [...new Set(values)] };
    }
    return references;
}
//# sourceMappingURL=parameter-import.js.map