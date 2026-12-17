import { serializeAm } from "../export/results.js";
import { extractFileDateMs } from "./flight-authorization.js";
function toAmRelativePath(binRelativePath) {
    return binRelativePath.replace(/\.bin$/i, ".am");
}
export async function processBatchEntries(entries, runner, options) {
    const startedAt = Date.now();
    const sinceMs = options.sinceDate ? Date.parse(`${options.sinceDate}T00:00:00`) : Number.NaN;
    const metricCatalog = Object.fromEntries(options.metrics.metrics.map((metric) => [metric.id, metric]));
    const items = [];
    const generatedAmFiles = [];
    let processed = 0;
    let skippedNoPrf = 0;
    let skippedExistingAm = 0;
    let skippedByDate = 0;
    let errors = 0;
    for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        options.onProgress?.({ current: index + 1, total: entries.length, fileName: entry.fileName });
        if (Number.isFinite(sinceMs)) {
            const dateMs = extractFileDateMs(entry.fileName, entry.lastModified);
            if (dateMs !== null && dateMs < sinceMs) {
                skippedByDate += 1;
                items.push({ relativePath: entry.relativePath, status: "SKIPPED_DATE" });
                continue;
            }
        }
        if (!entry.hasPrf) {
            skippedNoPrf += 1;
            items.push({ relativePath: entry.relativePath, status: "SKIPPED_NO_PRF" });
            continue;
        }
        if (options.skipExistingAm && entry.hasAm) {
            skippedExistingAm += 1;
            items.push({ relativePath: entry.relativePath, status: "SKIPPED_EXISTING_AM" });
            continue;
        }
        try {
            const [bytes, prfText] = await Promise.all([entry.readBytes(), entry.readPrfText()]);
            const result = await runner.analyzeBin(entry.fileName, bytes, options.profile, options.sections, options.metrics);
            const timeReader = Object.fromEntries(Object.entries(result.phases.markers).map(([id, marker]) => [id, marker.time]));
            const amText = serializeAm({
                metadata: {
                    fastlogVersion: options.fastlogVersion,
                    profileId: options.profile.id,
                    profileVersion: options.profile.version
                },
                metrics: metricCatalog,
                criteria: options.profile.criteria,
                sections: options.sections.sections,
                windows: result.phases.sections,
                results: result.metrics,
                timeReader,
                prfText,
                parameterResults: result.parameters
            });
            const amPath = toAmRelativePath(entry.relativePath);
            await entry.writeAm(amText);
            generatedAmFiles.push({ relativePath: amPath, content: amText });
            processed += 1;
            items.push({
                relativePath: entry.relativePath,
                status: "PROCESSED",
                amPath,
                alertCount: result.metrics.filter((m) => m.status === "ALERT").length,
                warnCount: result.metrics.filter((m) => m.status === "WARN").length
            });
        }
        catch (error) {
            errors += 1;
            items.push({
                relativePath: entry.relativePath,
                status: "ERROR",
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }
    return {
        totalFound: entries.length,
        processed,
        skippedNoPrf,
        skippedExistingAm,
        skippedByDate,
        errors,
        durationMs: Date.now() - startedAt,
        items,
        generatedAmFiles
    };
}
//# sourceMappingURL=batch-processor.js.map