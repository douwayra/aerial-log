import { formatCriterionThreshold } from "./threshold-format.js";
import { validateCriteria } from "./validate-criteria.js";
import { validateMetricsConfiguration } from "./validate-metrics.js";
import { validateProfile } from "./validate-profile.js";
import { validateSectionsConfiguration } from "./validate-sections.js";
export { formatCriterionThreshold };
function clone(value) {
    return JSON.parse(JSON.stringify(value));
}
function todayDate(now) {
    return (now ? now() : new Date().toISOString()).slice(0, 10);
}
export function toMetricCatalog(metricsConfig) {
    return Object.fromEntries(metricsConfig.metrics.map((metric) => [metric.id, metric]));
}
export class ConfigStore {
    maxProfiles;
    now;
    sectionsConfig;
    metricsConfig;
    exclusions;
    profilesMap = new Map();
    constructor(sections, metrics, profiles, exclusions = [], options = {}) {
        this.maxProfiles = options.maxProfiles ?? 3;
        if (!Number.isInteger(this.maxProfiles) || this.maxProfiles < 1) {
            throw new Error("maxProfiles must be an integer >= 1.");
        }
        this.now = options.now;
        validateSectionsConfiguration(sections, "sections.json");
        this.sectionsConfig = clone(sections);
        const knownSections = this.knownSectionIds();
        validateMetricsConfiguration(metrics, knownSections, "metrics.json");
        this.metricsConfig = clone(metrics);
        this.exclusions = clone(exclusions);
        for (const rawProfile of profiles) {
            this.registerValidatedProfile(rawProfile, "profiles");
        }
    }
    knownSectionIds() {
        return new Set(this.sectionsConfig.sections.map((section) => section.id));
    }
    knownMarkerIds() {
        return new Set([
            ...this.sectionsConfig.markers.map((marker) => marker.id),
            ...this.sectionsConfig.computedMarkers
        ]);
    }
    getSections() {
        return clone(this.sectionsConfig);
    }
    getMetrics() {
        return clone(this.metricsConfig);
    }
    getMetricCatalog() {
        return toMetricCatalog(this.getMetrics());
    }
    getExclusions() {
        return clone(this.exclusions);
    }
    listProfiles() {
        return [...this.profilesMap.values()].map((profile) => clone(profile));
    }
    getProfile(id) {
        const profile = this.profilesMap.get(id);
        if (!profile)
            throw new Error(`Unknown profile "${id}".`);
        return clone(profile);
    }
    hasProfile(id) {
        return this.profilesMap.has(id);
    }
    assertCanAddProfile(id) {
        if (this.profilesMap.has(id)) {
            throw new Error(`Profile "${id}" already exists.`);
        }
        if (this.profilesMap.size >= this.maxProfiles) {
            throw new Error(`Limite de ${this.maxProfiles} profil(s) atteinte. Supprimez un profil avant d'en créer un nouveau.`);
        }
    }
    registerValidatedProfile(rawProfile, sourceLabel) {
        const candidate = clone(rawProfile);
        const idHint = typeof candidate === "object" && candidate !== null && "id" in candidate
            ? String(candidate.id ?? sourceLabel)
            : sourceLabel;
        validateProfile(candidate, this.getMetricCatalog(), this.knownSectionIds(), this.knownMarkerIds(), `${idHint}.json`);
        this.assertCanAddProfile(candidate.id);
        this.profilesMap.set(candidate.id, candidate);
        return clone(candidate);
    }
    createProfile(profile) {
        return this.registerValidatedProfile(profile, profile.id || "new_profile");
    }
    importProfileJson(jsonText, fileName = "imported-profile.json") {
        let parsed;
        try {
            parsed = JSON.parse(jsonText);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`${fileName}: JSON invalide (${message}).`);
        }
        return this.registerValidatedProfile(parsed, fileName);
    }
    exportProfileJson(id) {
        const profile = this.getProfile(id);
        return `${JSON.stringify(profile, null, 2)}\n`;
    }
    duplicateProfile(sourceId, newId, newName, author = "Utilisateur") {
        const source = this.getProfile(sourceId);
        const duplicated = {
            ...source,
            id: newId,
            name: newName,
            version: 1,
            changelog: [{
                    version: 1,
                    date: todayDate(this.now),
                    author,
                    summary: `Dupliqué depuis ${source.name} (${source.id} v${source.version}).`
                }]
        };
        return this.createProfile(duplicated);
    }
    renameProfile(id, newName, metadata) {
        const trimmed = newName.trim();
        if (!trimmed)
            throw new Error("Le nom du profil ne peut pas être vide.");
        const current = this.getProfile(id);
        return this.saveProfile({ ...current, name: trimmed }, {
            author: metadata?.author ?? "Utilisateur",
            summary: metadata?.summary ?? `Renommage en "${trimmed}".`
        });
    }
    deleteProfile(id) {
        if (!this.profilesMap.has(id)) {
            throw new Error(`Unknown profile "${id}".`);
        }
        if (this.profilesMap.size <= 1) {
            throw new Error("Impossible de supprimer le dernier profil configuré.");
        }
        this.profilesMap.delete(id);
    }
    saveProfile(updated, metadata) {
        if (!this.profilesMap.has(updated.id)) {
            throw new Error(`Unknown profile "${updated.id}".`);
        }
        const summary = metadata.summary.trim();
        if (!summary) {
            throw new Error("Un résumé de modification est requis pour enregistrer le profil.");
        }
        const author = metadata.author.trim() || "Utilisateur";
        const previous = this.profilesMap.get(updated.id);
        const nextVersion = previous.version + 1;
        const nextProfile = {
            ...clone(updated),
            version: nextVersion,
            changelog: [
                ...clone(previous.changelog),
                {
                    version: nextVersion,
                    date: todayDate(this.now),
                    author,
                    summary
                }
            ]
        };
        validateProfile(nextProfile, this.getMetricCatalog(), this.knownSectionIds(), this.knownMarkerIds(), `${nextProfile.id}.json`);
        this.profilesMap.set(nextProfile.id, nextProfile);
        return clone(nextProfile);
    }
    copyCriteria(sourceProfileId, targetProfileId, options = {}) {
        const source = this.getProfile(sourceProfileId);
        const target = this.getProfile(targetProfileId);
        const overwrite = options.overwriteExisting ?? true;
        const sectionFilter = options.section;
        const sourceItems = source.criteria.filter((criterion) => {
            if (sectionFilter && criterion.section !== sectionFilter)
                return false;
            if (options.keys && !options.keys.has(`${criterion.section}\u0000${criterion.metric}`))
                return false;
            return true;
        });
        const merged = new Map(target.criteria.map((criterion) => [`${criterion.section}\u0000${criterion.metric}`, criterion]));
        let copied = 0;
        let overwritten = 0;
        let skipped = 0;
        for (const item of sourceItems) {
            const key = `${item.section}\u0000${item.metric}`;
            if (merged.has(key)) {
                if (!overwrite) {
                    skipped += 1;
                    continue;
                }
                overwritten += 1;
            }
            else {
                copied += 1;
            }
            merged.set(key, clone(item));
        }
        const orderBySection = new Map(this.sectionsConfig.sections.map((s) => [s.id, s.order]));
        const nextCriteria = [...merged.values()].sort((left, right) => (orderBySection.get(left.section) ?? Number.MAX_SAFE_INTEGER) -
            (orderBySection.get(right.section) ?? Number.MAX_SAFE_INTEGER) ||
            left.metric.localeCompare(right.metric));
        validateCriteria(nextCriteria, this.getMetricCatalog(), this.knownSectionIds(), `${target.id}.json`);
        const saved = this.saveProfile({ ...target, criteria: nextCriteria }, {
            author: options.author ?? "Utilisateur",
            summary: options.summary ?? `Copie de critères depuis ${source.name} (${copied} ajoutés, ${overwritten} remplacés).`
        });
        return {
            profile: saved,
            report: { copied, overwritten, skipped }
        };
    }
    addMetric(metric) {
        if (metric.kind === "computed") {
            throw new Error("Les métriques de type computed ne peuvent pas être créées dynamiquement.");
        }
        const candidate = {
            metrics: [...clone(this.metricsConfig.metrics), clone(metric)]
        };
        validateMetricsConfiguration(candidate, this.knownSectionIds(), "metrics.json");
        this.metricsConfig = candidate;
        return this.getMetrics();
    }
    isMetricAvailableForProfile(metric, profile) {
        if ("source" in metric && metric.source && "role" in metric.source) {
            return Object.hasOwn(profile.roles, metric.source.role);
        }
        if (metric.kind === "formula") {
            const catalog = new Map(this.metricsConfig.metrics.map((entry) => [entry.id, entry]));
            const deps = this.metricsConfig.metrics.filter((candidate) => new RegExp(`\\b${candidate.id}\\b`).test(metric.expr));
            return deps.every((dep) => {
                const entry = catalog.get(dep.id);
                return entry ? this.isMetricAvailableForProfile(entry, profile) : true;
            });
        }
        return true;
    }
    availableMetricsForSection(sectionId, profile) {
        return this.metricsConfig.metrics
            .filter((metric) => metric.sections.includes(sectionId) &&
            this.isMetricAvailableForProfile(metric, profile))
            .map((metric) => clone(metric));
    }
    compareCriterionValues(criterion, referenceProfile) {
        const ref = referenceProfile.criteria.find((item) => item.section === criterion.section && item.metric === criterion.metric) ?? null;
        if (!ref)
            return { reference: null, differs: true };
        const differs = ref.min !== criterion.min ||
            ref.max !== criterion.max ||
            ref.enabled !== criterion.enabled ||
            ref.severity !== criterion.severity;
        return { reference: clone(ref), differs };
    }
    buildDiffSummary(oldCriteria, newCriteria, severityDefault = "ALERT") {
        const oldMap = new Map(oldCriteria.map((c) => [`${c.section}\u0000${c.metric}`, c]));
        let changes = 0;
        for (const next of newCriteria) {
            const prev = oldMap.get(`${next.section}\u0000${next.metric}`);
            if (!prev ||
                prev.min !== next.min ||
                prev.max !== next.max ||
                prev.enabled !== next.enabled ||
                (prev.severity ?? severityDefault) !== (next.severity ?? severityDefault)) {
                changes += 1;
            }
        }
        return changes;
    }
}
//# sourceMappingURL=config-store.js.map