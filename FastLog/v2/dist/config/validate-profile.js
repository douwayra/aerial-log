import { Ajv } from "ajv";
import profileSchema from "./profile.schema.json" with { type: "json" };
import criterionSchema from "./criterion.schema.json" with { type: "json" };
import { ConfigValidationError, validateCriteria } from "./validate-criteria.js";
const ajv = new Ajv({ allErrors: true, strict: true });
ajv.addSchema(criterionSchema);
const validateSchema = ajv.compile(profileSchema);
export function validateProfile(input, catalog, sections, markers, fileName) {
    if (!validateSchema(input)) {
        const error = validateSchema.errors?.[0];
        throw new ConfigValidationError(fileName, error?.instancePath ?? "/", error?.message ?? "profile is invalid");
    }
    for (const [index, section] of input.sectionsEnabled.entries()) {
        if (!sections.has(section)) {
            throw new ConfigValidationError(fileName, `/sectionsEnabled/${index}`, `unknown section "${section}"`);
        }
    }
    for (const marker of Object.keys(input.markerOverrides)) {
        if (!markers.has(marker)) {
            throw new ConfigValidationError(fileName, `/markerOverrides/${marker}`, `unknown marker "${marker}"`);
        }
    }
    validateCriteria(input.criteria, catalog, sections, fileName);
}
//# sourceMappingURL=validate-profile.js.map