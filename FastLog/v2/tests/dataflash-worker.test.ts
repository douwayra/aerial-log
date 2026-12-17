import { describe, expect, it, vi } from "vitest"
import {
  DataflashWorkerClient,
  type DataflashWorkerPort,
  type DataflashWorkerResponse
} from "../src/worker/dataflash-worker-client.js"
import {
  installDataflashWorker,
  type DataflashParserLike
} from "../src/worker/dataflash-worker-runtime.js"
import type { DataflashAnalysisInput } from "../src/worker/dataflash-analysis.js"

class FakeWorkerScope {
  listener?: (event: MessageEvent<unknown>) => void
  readonly responses: unknown[] = []

  addEventListener(_type: "message", listener: (event: MessageEvent<unknown>) => void): void {
    this.listener = listener
  }

  postMessage(message: unknown): void {
    this.responses.push(message)
  }

  send(data: unknown): void {
    this.listener?.({ data } as MessageEvent<unknown>)
  }
}

class FakeWorkerPort implements DataflashWorkerPort {
  messageListener?: (event: MessageEvent<DataflashWorkerResponse>) => void
  errorListener?: (event: ErrorEvent) => void
  postMessage = vi.fn<(message: unknown, transfer: Transferable[]) => void>()
  terminate = vi.fn()

  addEventListener(type: "message", listener: (event: MessageEvent<DataflashWorkerResponse>) => void): void
  addEventListener(type: "error", listener: (event: ErrorEvent) => void): void
  addEventListener(
    type: "message" | "error",
    listener: ((event: MessageEvent<DataflashWorkerResponse>) => void) | ((event: ErrorEvent) => void)
  ): void {
    if (type === "message") {
      this.messageListener = listener as (event: MessageEvent<DataflashWorkerResponse>) => void
    } else {
      this.errorListener = listener as (event: ErrorEvent) => void
    }
  }

  reply(message: DataflashWorkerResponse): void {
    this.messageListener?.({ data: message } as MessageEvent<DataflashWorkerResponse>)
  }
}

function fakeParser(): DataflashParserLike {
  return {
    messageTypes: { MSG: {}, PARM: {}, "BAT[0]": {} },
    processData: vi.fn(),
    get(message) {
      if (message === "MSG") {
        return {
          TimeUS: new Float64Array([1_000_000, 2_500_000]),
          Message: ["Throttle armed", "Mission: 2 WP"]
        }
      }
      if (message === "PARM") {
        return {
          Name: ["Q_FRAME_CLASS", "Q_FRAME_CLASS", "Q_M_THST_HOVER"],
          Value: new Float32Array([1, 2, 0.31])
        }
      }
      return undefined
    },
    get_instance(message, instance, field) {
      if (message !== "BAT" || instance !== 0) return undefined
      if (field === "TimeUS") return new Float64Array([1_000_000, 2_000_000, 3_000_000])
      if (field === "Curr") return new Float32Array([20, 30, 40])
      return undefined
    }
  }
}

describe("DataFlash parser worker runtime", () => {
  it("parses logs in the worker and returns normalized MSG/PARM data", () => {
    const scope = new FakeWorkerScope()
    const parser = fakeParser()
    installDataflashWorker(scope, () => parser)
    const bytes = new ArrayBuffer(4)
    scope.send({ type: "parse", requestId: "parse-1", fileName: "flight.bin", bytes })

    expect(parser.processData).toHaveBeenCalledWith(bytes)
    const response = scope.responses[0] as {
      result: { parameters: Record<string, number> }
    }
    expect(scope.responses).toHaveLength(1)
    expect(response.result.parameters).toEqual({
      Q_FRAME_CLASS: 2,
      Q_M_THST_HOVER: Math.fround(0.31)
    })
    expect(scope.responses[0]).toMatchObject({
      type: "parsed",
      requestId: "parse-1",
      result: {
        fileName: "flight.bin",
        availableMessages: ["BAT[0]", "MSG", "PARM"],
        logMessages: [
          { time: 1, text: "Throttle armed" },
          { time: 2.5, text: "Mission: 2 WP" }
        ],
        hasParameterMessage: true
      }
    })
  })

  it("reports invalid requests and parser errors explicitly", () => {
    const scope = new FakeWorkerScope()
    installDataflashWorker(scope, () => ({
      ...fakeParser(),
      processData() {
        throw new Error("invalid DataFlash file")
      }
    }))
    scope.send({ type: "parse", requestId: "parse-1", fileName: "bad.bin", bytes: new ArrayBuffer(1) })
    scope.send({ type: "parse", requestId: "", fileName: "bad.bin", bytes: new ArrayBuffer(1) })

    expect(scope.responses).toEqual([
      { type: "error", requestId: "parse-1", error: "invalid DataFlash file" },
      { type: "error", requestId: "", error: "Invalid DataFlash parser request." }
    ])
  })

  it("rejects files that contain no valid DataFlash message types", () => {
    const scope = new FakeWorkerScope()
    installDataflashWorker(scope, () => ({
      ...fakeParser(),
      messageTypes: {},
      processData: vi.fn()
    }))
    scope.send({ type: "parse", requestId: "parse-empty", fileName: "empty.bin", bytes: new ArrayBuffer(3) })

    expect(scope.responses).toEqual([{
      type: "error",
      requestId: "parse-empty",
      error: "Aucun message DataFlash valide n’a été trouvé dans le fichier."
    }])
  })

  it("runs phase, metric, and parameter analysis against the parsed worker log", () => {
    const scope = new FakeWorkerScope()
    const parser = fakeParser()
    installDataflashWorker(scope, () => parser)
    scope.send({ type: "parse", requestId: "parse-1", fileName: "flight.bin", bytes: new ArrayBuffer(1) })

    const input: DataflashAnalysisInput = {
      profile: {
        id: "test_quad",
        name: "Test Quad",
        description: "",
        frame: { vtolMotors: 4, layout: "quad_x", qFrameClass: 1 },
        firmware: "ArduPlane",
        version: 1,
        changelog: [],
        roles: {},
        sectionsEnabled: ["ff"],
        markerOverrides: {},
        criteria: [{
          section: "ff",
          metric: "battery_current_max",
          min: null,
          max: 35,
          enabled: true,
          severity: "ALERT"
        }],
        referenceParams: {
          Q_FRAME_CLASS: { mode: "exact", value: 2 }
        }
      },
      sections: {
        computedMarkers: [],
        markers: [
          { id: "start", text: "Throttle armed", occurrence: "first" },
          { id: "end", text: "Mission: 2 WP", occurrence: "first" }
        ],
        sections: [{
          id: "ff",
          label: "Full flight",
          order: 1,
          type: "markers",
          amPrefix: "ff_",
          start: { markers: ["start"], strategy: "first-available" },
          end: { markers: ["end"], strategy: "first-available" }
        }]
      },
      metrics: {
        metrics: [{
          id: "battery_current_max",
          label: "Battery current",
          kind: "simple",
          source: { message: "BAT", instance: 0, field: "Curr" },
          stat: { kind: "max" },
          sections: ["ff"]
        }]
      }
    }
    scope.send({ type: "analyze", requestId: "analyze-1", input })

    expect(scope.responses[1]).toMatchObject({
      type: "analyzed",
      requestId: "analyze-1",
      result: {
        phases: { sections: [{ status: "ACTIVE", start: 1, end: 2.5 }] },
        metrics: [{ value: 30, status: "OK", nSamples: 2 }],
        parameters: [{ name: "Q_FRAME_CLASS", actual: 2, status: "MATCH" }]
      }
    })
  })
})

describe("DataflashWorkerClient", () => {
  it("transfers a copy of the input buffer and resolves its matching response", async () => {
    const worker = new FakeWorkerPort()
    const client = new DataflashWorkerClient(worker)
    const input = new Uint8Array([1, 2, 3]).buffer
    const pending = client.parse("flight.bin", input)
    const [request, transfer] = worker.postMessage.mock.calls[0]!
    const requestData = request as { requestId: string; bytes: ArrayBuffer }
    expect(requestData.requestId).toBe("parse-1")
    expect(requestData.bytes).not.toBe(input)
    expect([...new Uint8Array(requestData.bytes)]).toEqual([1, 2, 3])
    expect(transfer[0]).toBe(requestData.bytes)
    expect(input.byteLength).toBe(3)

    const result = {
      fileName: "flight.bin",
      availableMessages: [],
      logMessages: [],
      parameters: {},
      hasParameterMessage: false
    }
    worker.reply({ type: "parsed", requestId: "parse-1", result })
    await expect(pending).resolves.toEqual(result)
    client.dispose()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it("transfers an owned input buffer without copying it", async () => {
    const worker = new FakeWorkerPort()
    const client = new DataflashWorkerClient(worker)
    const input = new Uint8Array([4, 5, 6]).buffer
    const pending = client.parseOwned("flight.bin", input)
    const [request, transfer] = worker.postMessage.mock.calls[0]!
    const requestData = request as { requestId: string; bytes: ArrayBuffer }
    expect(requestData.bytes).toBe(input)
    expect(transfer[0]).toBe(input)

    worker.reply({
      type: "parsed",
      requestId: "parse-1",
      result: {
        fileName: "flight.bin",
        availableMessages: [],
        logMessages: [],
        parameters: {},
        hasParameterMessage: false
      }
    })
    await expect(pending).resolves.toMatchObject({ fileName: "flight.bin" })
  })

  it("rejects empty logs and worker-reported errors", async () => {
    const worker = new FakeWorkerPort()
    const client = new DataflashWorkerClient(worker)
    await expect(client.parse("empty.bin", new ArrayBuffer(0))).rejects.toThrow(/empty/)
    const pending = client.parse("bad.bin", new ArrayBuffer(1))
    worker.reply({ type: "error", requestId: "parse-1", error: "invalid DataFlash file" })
    await expect(pending).rejects.toThrow("invalid DataFlash file")
    client.dispose()
  })

  it("sends analysis inputs to the retained worker log", async () => {
    const worker = new FakeWorkerPort()
    const client = new DataflashWorkerClient(worker)
    const input = {
      profile: {
        id: "test_quad",
        name: "Test Quad",
        description: "",
        frame: { vtolMotors: 4, layout: "quad_x", qFrameClass: 1 },
        firmware: "ArduPlane",
        version: 1,
        changelog: [],
        roles: {},
        sectionsEnabled: [],
        markerOverrides: {},
        criteria: [],
        referenceParams: {}
      },
      sections: { computedMarkers: [], markers: [], sections: [] },
      metrics: { metrics: [] }
    } satisfies DataflashAnalysisInput
    const pending = client.analyze(input)
    const [request] = worker.postMessage.mock.calls[0]!
    expect(request).toMatchObject({ type: "analyze", requestId: "analyze-1", input })
    worker.reply({
      type: "analyzed",
      requestId: "analyze-1",
      result: {
        phases: { flightMode: "vertical-only", markers: {}, sections: [], missingMarkers: [] },
        metrics: [],
        parameters: [],
        flightDurationSeconds: null
      }
    })
    await expect(pending).resolves.toMatchObject({ metrics: [], parameters: [] })
    client.dispose()
  })

  it("extracts downsampled metric series from the retained worker log", async () => {
    const scope = new FakeWorkerScope()
    installDataflashWorker(scope, fakeParser)
    scope.send({ type: "parse", requestId: "parse-1", fileName: "flight.bin", bytes: new ArrayBuffer(1) })
    scope.send({
      type: "series",
      requestId: "series-1",
      input: {
        metricId: "battery_current_max",
        profile: {
          id: "test_quad",
          name: "Test Quad",
          description: "",
          frame: { vtolMotors: 4, layout: "quad_x", qFrameClass: 1 },
          firmware: "ArduPlane",
          version: 1,
          changelog: [],
          roles: {},
          sectionsEnabled: ["ff"],
          markerOverrides: {},
          criteria: [],
          referenceParams: {}
        },
        metrics: {
          metrics: [{
            id: "battery_current_max",
            label: "Battery current",
            kind: "simple",
            source: { message: "BAT", instance: 0, field: "Curr" },
            stat: { kind: "max" },
            sections: ["ff"]
          }]
        }
      }
    })

    expect(scope.responses[1]).toMatchObject({
      type: "series",
      requestId: "series-1",
      result: {
        metricId: "battery_current_max",
        traces: [{
          label: "BAT[0].Curr",
          samples: [
            { time: 1, value: 20 },
            { time: 2, value: 30 },
            { time: 3, value: 40 }
          ]
        }]
      }
    })
  })
})
