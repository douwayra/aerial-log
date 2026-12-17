function createWorker() {
    return new Worker(new URL("../../worker/dataflash-parser.worker.mjs", import.meta.url), { type: "module" });
}
export class DataflashWorkerClient {
    worker;
    pending = new Map();
    nextRequestId = 0;
    disposed = false;
    constructor(worker = createWorker()) {
        this.worker = worker;
        this.worker.addEventListener("message", (event) => this.onMessage(event.data));
        this.worker.addEventListener("error", (event) => {
            const error = new Error(event.message || "The DataFlash parser worker failed.");
            for (const request of this.pending.values())
                request.reject(error);
            this.pending.clear();
        });
    }
    parse(fileName, bytes) {
        if (this.disposed)
            return Promise.reject(new Error("The DataFlash parser worker is disposed."));
        if (!fileName.trim())
            return Promise.reject(new Error("A log filename is required."));
        if (bytes.byteLength === 0)
            return Promise.reject(new Error("The selected log file is empty."));
        const transferableBytes = bytes.slice(0);
        return this.parseBuffer(fileName, transferableBytes);
    }
    parseOwned(fileName, bytes) {
        if (this.disposed)
            return Promise.reject(new Error("The DataFlash parser worker is disposed."));
        if (!fileName.trim())
            return Promise.reject(new Error("A log filename is required."));
        if (bytes.byteLength === 0)
            return Promise.reject(new Error("The selected log file is empty."));
        return this.parseBuffer(fileName, bytes);
    }
    parseBuffer(fileName, bytes) {
        return this.request("parse", "parsed", {
            fileName,
            bytes
        }, [bytes]);
    }
    analyze(input) {
        if (this.disposed)
            return Promise.reject(new Error("The DataFlash parser worker is disposed."));
        return this.request("analyze", "analyzed", { input });
    }
    getMetricSeries(input) {
        if (this.disposed)
            return Promise.reject(new Error("The DataFlash parser worker is disposed."));
        return this.request("series", "series", { input });
    }
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        this.worker.terminate();
        for (const request of this.pending.values()) {
            request.reject(new Error("The DataFlash parser worker was terminated."));
        }
        this.pending.clear();
    }
    onMessage(message) {
        const request = this.pending.get(message.requestId);
        if (!request)
            return;
        this.pending.delete(message.requestId);
        if (message.type === "error") {
            request.reject(new Error(message.error || "The DataFlash parser worker returned an error."));
            return;
        }
        if (message.type !== request.expectedType) {
            request.reject(new Error(`Expected a "${request.expectedType}" response but received "${message.type}".`));
            return;
        }
        if (!message.result) {
            request.reject(new Error("The DataFlash parser worker returned an empty result."));
            return;
        }
        request.resolve(message.result);
    }
    request(type, expectedType, payload, transfer = []) {
        const requestId = `${type}-${++this.nextRequestId}`;
        return new Promise((resolve, reject) => {
            this.pending.set(requestId, {
                expectedType,
                resolve: (result) => resolve(result),
                reject
            });
            try {
                this.worker.postMessage({ type, requestId, ...payload }, transfer);
            }
            catch (error) {
                this.pending.delete(requestId);
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }
}
//# sourceMappingURL=dataflash-worker-client.js.map