import type { ParsedDataflashLog } from "./dataflash-worker-runtime.js"
import type {
  DataflashAnalysisInput,
  DataflashAnalysisResult,
  MetricSeriesRequestInput,
  MetricSeriesResult
} from "./dataflash-analysis.js"

export interface DataflashWorkerResponse {
  type: "parsed" | "analyzed" | "series" | "error"
  requestId: string
  result?: ParsedDataflashLog | DataflashAnalysisResult | MetricSeriesResult
  error?: string
}

export interface DataflashWorkerPort {
  addEventListener(type: "message", listener: (event: MessageEvent<DataflashWorkerResponse>) => void): void
  addEventListener(type: "error", listener: (event: ErrorEvent) => void): void
  postMessage(message: unknown, transfer: Transferable[]): void
  terminate(): void
}

interface PendingRequest {
  expectedType: "parsed" | "analyzed" | "series"
  resolve(result: unknown): void
  reject(error: Error): void
}

function createWorker(): DataflashWorkerPort {
  return new Worker(
    new URL("../../worker/dataflash-parser.worker.mjs", import.meta.url),
    { type: "module" }
  )
}

export class DataflashWorkerClient {
  private readonly worker: DataflashWorkerPort
  private readonly pending = new Map<string, PendingRequest>()
  private nextRequestId = 0
  private disposed = false

  constructor(worker: DataflashWorkerPort = createWorker()) {
    this.worker = worker
    this.worker.addEventListener("message", (event) => this.onMessage(event.data))
    this.worker.addEventListener("error", (event) => {
      const error = new Error(event.message || "The DataFlash parser worker failed.")
      for (const request of this.pending.values()) request.reject(error)
      this.pending.clear()
    })
  }

  parse(fileName: string, bytes: ArrayBuffer): Promise<ParsedDataflashLog> {
    if (this.disposed) return Promise.reject(new Error("The DataFlash parser worker is disposed."))
    if (!fileName.trim()) return Promise.reject(new Error("A log filename is required."))
    if (bytes.byteLength === 0) return Promise.reject(new Error("The selected log file is empty."))

    const transferableBytes = bytes.slice(0)
    return this.parseBuffer(fileName, transferableBytes)
  }

  parseOwned(fileName: string, bytes: ArrayBuffer): Promise<ParsedDataflashLog> {
    if (this.disposed) return Promise.reject(new Error("The DataFlash parser worker is disposed."))
    if (!fileName.trim()) return Promise.reject(new Error("A log filename is required."))
    if (bytes.byteLength === 0) return Promise.reject(new Error("The selected log file is empty."))

    return this.parseBuffer(fileName, bytes)
  }

  private parseBuffer(fileName: string, bytes: ArrayBuffer): Promise<ParsedDataflashLog> {
    return this.request("parse", "parsed", {
      fileName,
      bytes
    }, [bytes])
  }

  analyze(input: DataflashAnalysisInput): Promise<DataflashAnalysisResult> {
    if (this.disposed) return Promise.reject(new Error("The DataFlash parser worker is disposed."))
    return this.request("analyze", "analyzed", { input })
  }

  getMetricSeries(input: MetricSeriesRequestInput): Promise<MetricSeriesResult> {
    if (this.disposed) return Promise.reject(new Error("The DataFlash parser worker is disposed."))
    return this.request("series", "series", { input })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker.terminate()
    for (const request of this.pending.values()) {
      request.reject(new Error("The DataFlash parser worker was terminated."))
    }
    this.pending.clear()
  }

  private onMessage(message: DataflashWorkerResponse): void {
    const request = this.pending.get(message.requestId)
    if (!request) return
    this.pending.delete(message.requestId)
    if (message.type === "error") {
      request.reject(new Error(message.error || "The DataFlash parser worker returned an error."))
      return
    }
    if (message.type !== request.expectedType) {
      request.reject(new Error(
        `Expected a "${request.expectedType}" response but received "${message.type}".`
      ))
      return
    }
    if (!message.result) {
      request.reject(new Error("The DataFlash parser worker returned an empty result."))
      return
    }
    request.resolve(message.result)
  }

  private request<T>(
    type: "parse" | "analyze" | "series",
    expectedType: "parsed" | "analyzed" | "series",
    payload: Record<string, unknown>,
    transfer: Transferable[] = []
  ): Promise<T> {
    const requestId = `${type}-${++this.nextRequestId}`
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, {
        expectedType,
        resolve: (result) => resolve(result as T),
        reject
      })
      try {
        this.worker.postMessage({ type, requestId, ...payload }, transfer)
      } catch (error) {
        this.pending.delete(requestId)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }
}
