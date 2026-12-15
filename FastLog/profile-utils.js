/* global module */
(function (root) {
    function parseParameterFile(text) {
        const parameters = {}
        const seen = new Set()

        for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
            const line = rawLine.trim()
            if (!line || line.startsWith("#") || line.startsWith("//")) continue

            const [rawName, ...rawValues] = line.split(",")
            const name = rawName.trim()
            const values = rawValues.map((value) => value.trim())
            if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || values.length === 0 || values.some((value) => !value || /[\r\n,]/.test(value))) {
                throw new Error(`Ligne ${index + 1} invalide dans le fichier de paramètres.`)
            }
            if (seen.has(name)) {
                throw new Error(`Le paramètre ${name} apparaît plusieurs fois.`)
            }

            seen.add(name)
            parameters[name] = values.length === 1 ? values[0] : values
        }

        return parameters
    }

    function parseParameterValues(text) {
        const values = text.split(",").map((value) => value.trim())
        if (values.some((value) => !value || /[\r\n]/.test(value))) {
            throw new Error("Saisissez une ou plusieurs valeurs séparées par des virgules.")
        }
        return values.length === 1 ? values[0] : values
    }

    function serializeParameterFile(parameters) {
        return Object.entries(parameters)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([name, value]) => {
                if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
                    throw new Error(`Nom de paramètre invalide : ${name}`)
                }
                const values = Array.isArray(value) ? value : [value]
                if (values.length === 0 || values.some((item) => {
                    const text = String(item).trim()
                    return !text || /[\r\n,]/.test(text)
                })) {
                    throw new Error(`Valeur invalide pour le paramètre ${name}.`)
                }
                return `${name},${values.map((item) => String(item).trim()).join(",")}`
            })
            .join("\n") + "\n"
    }

    const api = { parseParameterFile, parseParameterValues, serializeParameterFile }
    root.FastLogProfileUtils = api
    if (typeof module !== "undefined" && module.exports) module.exports = api
})(globalThis)
