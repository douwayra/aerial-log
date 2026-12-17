import { getFormulaDependencies } from "../metrics/formula.js";
function clone(value) {
    return JSON.parse(JSON.stringify(value));
}
function todayDate() {
    return new Date().toISOString().slice(0, 10);
}
export function validateCriterionList(criteria, metricsById, knownSections, fileName = "profile.json") {
    if (!Array.isArray(criteria)) {
        throw new Error(`${fileName}/criteria: doit être un tableau.`);
    }
    const seen = new Set();
    for (const [index, item] of criteria.entries()) {
        if (!item || typeof item !== "object") {
            throw new Error(`${fileName}/criteria/${index}: objet invalide.`);
        }
        const c = item;
        if (typeof c.section !== "string" || !knownSections.has(c.section)) {
            throw new Error(`${fileName}/criteria/${index}/section: section inconnue "${String(c.section)}".`);
        }
        if (typeof c.metric !== "string" || !metricsById.has(c.metric)) {
            throw new Error(`${fileName}/criteria/${index}/metric: métrique inconnue "${String(c.metric)}".`);
        }
        const metric = metricsById.get(c.metric);
        if (!metric.sections.includes(c.section)) {
            throw new Error(`${fileName}/criteria/${index}: métrique "${c.metric}" non autorisée dans "${c.section}".`);
        }
        if (c.min !== null && (typeof c.min !== "number" || !Number.isFinite(c.min))) {
            throw new Error(`${fileName}/criteria/${index}/min: nombre ou null attendu.`);
        }
        if (c.max !== null && (typeof c.max !== "number" || !Number.isFinite(c.max))) {
            throw new Error(`${fileName}/criteria/${index}/max: nombre ou null attendu.`);
        }
        if (c.min !== null && c.max !== null && c.min >= c.max) {
            throw new Error(`${fileName}/criteria/${index}: min (${c.min}) doit être strictement inférieur à max (${c.max}).`);
        }
        if (typeof c.enabled !== "boolean") {
            throw new Error(`${fileName}/criteria/${index}/enabled: booléen attendu.`);
        }
        if (c.severity !== "ALERT" && c.severity !== "WARN") {
            throw new Error(`${fileName}/criteria/${index}/severity: ALERT ou WARN attendu.`);
        }
        const key = `${c.section}\u0000${c.metric}`;
        if (seen.has(key)) {
            throw new Error(`${fileName}/criteria/${index}: critère en double (${c.section}, ${c.metric}).`);
        }
        seen.add(key);
    }
    return criteria;
}
export function validateProfileRules(input, metricsById, knownSections, knownMarkers, fileName = "profile.json") {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new Error(`${fileName}: objet profil attendu.`);
    }
    const p = input;
    if (typeof p.id !== "string" || !/^[a-z][a-z0-9_]*$/.test(p.id)) {
        throw new Error(`${fileName}/id: identifiant snake_case invalide.`);
    }
    if (typeof p.name !== "string" || !p.name.trim()) {
        throw new Error(`${fileName}/name: nom obligatoire.`);
    }
    if (!p.frame || typeof p.frame.vtolMotors !== "number" || !p.frame.layout || typeof p.frame.qFrameClass !== "number") {
        throw new Error(`${fileName}/frame: champs frame incomplets.`);
    }
    if (typeof p.version !== "number" || !Number.isInteger(p.version) || p.version < 1) {
        throw new Error(`${fileName}/version: entier >= 1 attendu.`);
    }
    if (!Array.isArray(p.changelog)) {
        throw new Error(`${fileName}/changelog: tableau attendu.`);
    }
    if (!p.roles || typeof p.roles !== "object" || Array.isArray(p.roles)) {
        throw new Error(`${fileName}/roles: objet attendu.`);
    }
    if (!Array.isArray(p.sectionsEnabled)) {
        throw new Error(`${fileName}/sectionsEnabled: tableau attendu.`);
    }
    for (const section of p.sectionsEnabled) {
        if (!knownSections.has(section)) {
            throw new Error(`${fileName}/sectionsEnabled: section inconnue "${section}".`);
        }
    }
    if (!p.markerOverrides || typeof p.markerOverrides !== "object" || Array.isArray(p.markerOverrides)) {
        throw new Error(`${fileName}/markerOverrides: objet attendu.`);
    }
    for (const marker of Object.keys(p.markerOverrides)) {
        if (!knownMarkers.has(marker)) {
            throw new Error(`${fileName}/markerOverrides/${marker}: repère inconnu.`);
        }
    }
    if (!p.referenceParams || typeof p.referenceParams !== "object" || Array.isArray(p.referenceParams)) {
        throw new Error(`${fileName}/referenceParams: objet attendu.`);
    }
    validateCriterionList(p.criteria, metricsById, knownSections, fileName);
    return p;
}
export class BrowserConfigStore {
    maxProfiles;
    sectionsConfig;
    metricsConfig;
    exclusions;
    profilesMap = new Map();
    constructor(sections, metrics, profiles, exclusions = [], maxProfiles = 3) {
        this.maxProfiles = maxProfiles;
        this.sectionsConfig = clone(sections);
        this.metricsConfig = clone(metrics);
        this.exclusions = clone(exclusions);
        for (const profile of profiles) {
            const validated = validateProfileRules(clone(profile), this.metricsMap(), this.knownSectionIds(), this.knownMarkerIds(), `${profile.id}.json`);
            this.profilesMap.set(validated.id, validated);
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
    metricsMap() {
        return new Map(this.metricsConfig.metrics.map((metric) => [metric.id, metric]));
    }
    getSections() {
        return clone(this.sectionsConfig);
    }
    getMetrics() {
        return clone(this.metricsConfig);
    }
    getExclusions() {
        return clone(this.exclusions);
    }
    setExclusions(exclusions) {
        this.exclusions = clone(exclusions);
    }
    listProfiles() {
        return [...this.profilesMap.values()].map((profile) => clone(profile));
    }
    getProfile(id) {
        const profile = this.profilesMap.get(id);
        if (!profile)
            throw new Error(`Profil introuvable : "${id}".`);
        return clone(profile);
    }
    hasProfile(id) {
        return this.profilesMap.has(id);
    }
    createProfile(raw) {
        if (this.profilesMap.has(raw.id)) {
            throw new Error(`Le profil "${raw.id}" existe déjà.`);
        }
        if (this.profilesMap.size >= this.maxProfiles) {
            throw new Error(`Limite de ${this.maxProfiles} profils atteinte. Supprimez un profil avant d'en ajouter un autre.`);
        }
        const validated = validateProfileRules(clone(raw), this.metricsMap(), this.knownSectionIds(), this.knownMarkerIds(), `${raw.id}.json`);
        this.profilesMap.set(validated.id, validated);
        return clone(validated);
    }
    importProfileJson(jsonText, fileName = "profile.json") {
        let parsed;
        try {
            parsed = JSON.parse(jsonText);
        }
        catch (error) {
            throw new Error(`${fileName}: JSON invalide (${error instanceof Error ? error.message : String(error)}).`);
        }
        const candidate = parsed;
        if (typeof candidate.id === "string" && this.profilesMap.has(candidate.id)) {
            throw new Error(`Un profil "${candidate.id}" est déjà présent.`);
        }
        if (this.profilesMap.size >= this.maxProfiles) {
            throw new Error(`Limite de ${this.maxProfiles} profils atteinte. Supprimez un profil avant d'importer.`);
        }
        const validated = validateProfileRules(parsed, this.metricsMap(), this.knownSectionIds(), this.knownMarkerIds(), fileName);
        this.profilesMap.set(validated.id, validated);
        return clone(validated);
    }
    exportProfileJson(id) {
        return `${JSON.stringify(this.getProfile(id), null, 2)}\n`;
    }
    duplicateProfile(sourceId, newId, newName, author = "Utilisateur") {
        const source = this.getProfile(sourceId);
        return this.createProfile({
            ...source,
            id: newId,
            name: newName,
            version: 1,
            changelog: [{
                    version: 1,
                    date: todayDate(),
                    author,
                    summary: `Dupliqué depuis ${source.name} (v${source.version}).`
                }]
        });
    }
    deleteProfile(id) {
        if (!this.profilesMap.has(id))
            throw new Error(`Profil introuvable : "${id}".`);
        if (this.profilesMap.size <= 1)
            throw new Error("Impossible de supprimer le dernier profil.");
        this.profilesMap.delete(id);
    }
    saveProfile(updated, summary, author = "Utilisateur") {
        const previous = this.profilesMap.get(updated.id);
        if (!previous)
            throw new Error(`Profil introuvable : "${updated.id}".`);
        const trimmed = summary.trim();
        if (!trimmed)
            throw new Error("Veuillez saisir un résumé de modification.");
        const nextVersion = previous.version + 1;
        const candidate = {
            ...clone(updated),
            version: nextVersion,
            changelog: [
                ...clone(previous.changelog),
                {
                    version: nextVersion,
                    date: todayDate(),
                    author: author.trim() || "Utilisateur",
                    summary: trimmed
                }
            ]
        };
        const validated = validateProfileRules(candidate, this.metricsMap(), this.knownSectionIds(), this.knownMarkerIds(), `${updated.id}.json`);
        this.profilesMap.set(validated.id, validated);
        return clone(validated);
    }
    copyCriteria(sourceProfileId, targetProfileId, options = {}) {
        const source = this.getProfile(sourceProfileId);
        const target = this.getProfile(targetProfileId);
        const overwrite = options.overwriteExisting ?? true;
        const merged = new Map(target.criteria.map((c) => [`${c.section}\u0000${c.metric}`, c]));
        let copied = 0;
        let overwritten = 0;
        for (const item of source.criteria) {
            if (options.section && item.section !== options.section)
                continue;
            const key = `${item.section}\u0000${item.metric}`;
            if (merged.has(key)) {
                if (!overwrite)
                    continue;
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
        const saved = this.saveProfile({ ...target, criteria: nextCriteria }, `Copie de critères depuis ${source.name} (${copied} ajoutés, ${overwritten} remplacés).`);
        return { profile: saved, copied, overwritten };
    }
    addMetric(metric) {
        if (metric.kind === "computed") {
            throw new Error("Les métriques de type computed ne peuvent pas être ajoutées sans développement.");
        }
        if (!/^[a-z][a-z0-9_]*$/.test(metric.id)) {
            throw new Error("L'identifiant de la métrique doit être en snake_case (a-z, 0-9, _).");
        }
        if (this.metricsMap().has(metric.id)) {
            throw new Error(`La métrique "${metric.id}" existe déjà dans le catalogue.`);
        }
        if (!metric.label.trim()) {
            throw new Error("Le libellé de la métrique est obligatoire.");
        }
        if (!Array.isArray(metric.sections) || metric.sections.length === 0) {
            throw new Error("Sélectionnez au moins une section.");
        }
        const known = this.knownSectionIds();
        for (const section of metric.sections) {
            if (!known.has(section))
                throw new Error(`Section inconnue "${section}".`);
        }
        if (metric.kind === "formula") {
            const deps = getFormulaDependencies(metric.expr);
            const map = this.metricsMap();
            for (const dep of deps) {
                const target = map.get(dep);
                if (!target)
                    throw new Error(`Métrique référencée inconnue dans la formule : "${dep}".`);
                for (const section of metric.sections) {
                    if (!target.sections.includes(section)) {
                        throw new Error(`La dépendance "${dep}" n'est pas disponible dans la section "${section}".`);
                    }
                }
            }
        }
        this.metricsConfig = {
            metrics: [...clone(this.metricsConfig.metrics), clone(metric)]
        };
        return this.getMetrics();
    }
    isMetricAvailableForProfile(metric, profile) {
        if ("source" in metric && metric.source && "role" in metric.source) {
            return Object.hasOwn(profile.roles, metric.source.role);
        }
        if (metric.kind === "formula") {
            const map = this.metricsMap();
            try {
                return getFormulaDependencies(metric.expr).every((dep) => {
                    const entry = map.get(dep);
                    return entry ? this.isMetricAvailableForProfile(entry, profile) : false;
                });
            }
            catch {
                return false;
            }
        }
        return true;
    }
    availableMetricsForSection(sectionId, profile) {
        return this.metricsConfig.metrics
            .filter((metric) => metric.sections.includes(sectionId) &&
            this.isMetricAvailableForProfile(metric, profile))
            .map((metric) => clone(metric));
    }
    exportWorkspacePackJson(activeProfileId) {
        const resolvedActive = activeProfileId && this.profilesMap.has(activeProfileId)
            ? activeProfileId
            : this.listProfiles()[0]?.id ?? "";
        return JSON.stringify({
            format: "fastlog-v2-pack",
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            activeProfileId: resolvedActive,
            metrics: this.getMetrics(),
            profiles: this.listProfiles(),
            exclusions: this.getExclusions()
        }, null, 2);
    }
    importWorkspacePackJson(rawJson, fileName = "workspace-pack.json") {
        let parsed;
        try {
            parsed = JSON.parse(rawJson);
        }
        catch {
            throw new Error(`${fileName}: JSON invalide.`);
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error(`${fileName}: objet Pack d'équipe attendu.`);
        }
        const pack = parsed;
        if (pack.format !== "fastlog-v2-pack") {
            throw new Error(`${fileName}: format non reconnu (attendu "fastlog-v2-pack").`);
        }
        const metricsRaw = pack.metrics;
        if (!metricsRaw || !Array.isArray(metricsRaw.metrics) || metricsRaw.metrics.length === 0) {
            throw new Error(`${fileName}/metrics: liste de métriques obligatoire.`);
        }
        if (!Array.isArray(pack.profiles) || pack.profiles.length === 0) {
            throw new Error(`${fileName}/profiles: au moins un profil obligatoire.`);
        }
        if (pack.profiles.length > this.maxProfiles) {
            throw new Error(`${fileName}/profiles: maximum ${this.maxProfiles} profils autorisés.`);
        }
        const exclusions = Array.isArray(pack.exclusions)
            ? pack.exclusions
            : this.getExclusions();
        // Validate atomically using a fresh store before mutating current state
        const candidate = new BrowserConfigStore(this.sectionsConfig, metricsRaw, pack.profiles, exclusions, this.maxProfiles);
        this.metricsConfig = candidate.getMetrics();
        this.profilesMap = new Map(candidate.listProfiles().map((profile) => [profile.id, profile]));
        this.exclusions = candidate.getExclusions();
        const requestedActive = typeof pack.activeProfileId === "string" ? pack.activeProfileId : "";
        const activeProfileId = this.profilesMap.has(requestedActive)
            ? requestedActive
            : this.listProfiles()[0].id;
        return {
            activeProfileId,
            profileCount: this.profilesMap.size,
            metricCount: this.metricsConfig.metrics.length
        };
    }
}
//# sourceMappingURL=browser-store.js.map