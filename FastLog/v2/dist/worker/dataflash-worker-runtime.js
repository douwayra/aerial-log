import { analyzeDataflashLog, extractMetricSeries } from "./dataflash-analysis.js";
function isParseRequest(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const request = value;
    return request.type === "parse" &&
        typeof request.requestId === "string" &&
        request.requestId.length > 0 &&
        typeof request.fileName === "string" &&
        request.bytes instanceof ArrayBuffer;
}
function isAnalyzeRequest(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const request = value;
    return request.type === "analyze" &&
        typeof request.requestId === "string" &&
        request.requestId.length > 0 &&
        typeof request.input === "object" &&
        request.input !== null;
}
function isSeriesRequest(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const request = value;
    return request.type === "series" &&
        typeof request.requestId === "string" &&
        request.requestId.length > 0 &&
        typeof request.input === "object" &&
        request.input !== null;
}
function readLogMessages(parser) {
    const message = parser.get("MSG");
    if (!message?.TimeUS || !message.Message)
        return [];
    const messages = [];
    const count = Math.min(message.TimeUS.length, message.Message.length);
    for (let index = 0; index < count; index += 1) {
        const time = Number(message.TimeUS[index]) / 1_000_000;
        const text = message.Message[index];
        if (Number.isFinite(time) && typeof text === "string") {
            messages.push({ time, text });
        }
    }
    return messages;
}
function readParameters(parser) {
    const message = parser.get("PARM");
    if (!message)
        return { values: {}, present: false };
    if (!message.Name || !message.Value) {
        throw new Error("The PARM message is missing its Name or Value field.");
    }
    const values = {};
    const count = Math.min(message.Name.length, message.Value.length);
    for (let index = 0; index < count; index += 1) {
        const name = message.Name[index];
        const value = Number(message.Value[index]);
        if (typeof name !== "string" || name.length === 0 || !Number.isFinite(value))
            continue;
        values[name] = value;
    }
    return { values, present: true };
}
export function installDataflashWorker(scope, createParser) {
    let parser = null;
    scope.addEventListener("message", (event) => {
        const requestId = typeof event.data === "object" && event.data !== null &&
            "requestId" in event.data && typeof event.data.requestId === "string"
            ? event.data.requestId
            : "";
        if (isParseRequest(event.data)) {
            try {
                parser = createParser();
                parser.processData(event.data.bytes);
                if (Object.keys(parser.messageTypes).length === 0) {
                    throw new Error("Aucun message DataFlash valide n’a été trouvé dans le fichier.");
                }
                const parameters = readParameters(parser);
                const parsed = {
                    fileName: event.data.fileName,
                    availableMessages: Object.keys(parser.messageTypes).sort(),
                    logMessages: readLogMessages(parser),
                    parameters: parameters.values,
                    hasParameterMessage: parameters.present
                };
                scope.postMessage({
                    type: "parsed",
                    requestId: event.data.requestId,
                    result: parsed
                });
            }
            catch (error) {
                parser = null;
                scope.postMessage({
                    type: "error",
                    requestId: event.data.requestId,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
            return;
        }
        if (isSeriesRequest(event.data)) {
            try {
                if (!parser)
                    throw new Error("Load a .bin log before requesting series data.");
                const result = extractMetricSeries(parser, event.data.input);
                scope.postMessage({
                    type: "series",
                    requestId: event.data.requestId,
                    result
                });
            }
            catch (error) {
                scope.postMessage({
                    type: "error",
                    requestId: event.data.requestId,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
            return;
        }
        if (isAnalyzeRequest(event.data)) {
            try {
                if (!parser)
                    throw new Error("Load a .bin log before requesting an analysis.");
                const result = analyzeDataflashLog(parser, event.data.input);
                scope.postMessage({
                    type: "analyzed",
                    requestId: event.data.requestId,
                    result
                });
            }
            catch (error) {
                scope.postMessage({
                    type: "error",
                    requestId: event.data.requestId,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
            return;
        }
        if (isSeriesRequest(event.data)) {
            try {
                if (!parser)
                    throw new Error("Load a .bin log before requesting series data.");
                const result = extractMetricSeries(parser, event.data.input);
                scope.postMessage({
                    type: "series",
                    requestId: event.data.requestId,
                    result
                });
            }
            catch (error) {
                scope.postMessage({
                    type: "error",
                    requestId: event.data.requestId,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
            return;
        }
        if (typeof requestId === "string") {
            scope.postMessage({
                type: "error",
                requestId,
                error: "Invalid DataFlash parser request."
            });
        }
    });
}
//# sourceMappingURL=dataflash-worker-runtime.js.map