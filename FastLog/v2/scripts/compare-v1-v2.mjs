import fs from "node:fs"
import vm from "node:vm"
import { resolve } from "node:path"

globalThis.self = { addEventListener() {}, postMessage() {} }
const { default: DataflashParser } = await import("../../../modules/JsDataflashParser/parser.js")
const { analyzeDataflashLog } = await import("../dist/worker/dataflash-analysis.js")

const binPath = process.argv[2] ? resolve(process.argv[2]) : resolve("..", "..", "..", "2026-12-02 07-51-40.bin")
const sections = JSON.parse(fs.readFileSync(resolve("config", "sections.json"), "utf8"))
const metrics = JSON.parse(fs.readFileSync(resolve("config", "metrics.json"), "utf8"))
const exclusions = JSON.parse(fs.readFileSync(resolve("config", "param-exclusions.json"), "utf8"))
const quadProfile = JSON.parse(fs.readFileSync(resolve("profiles", "vtol_quad_can.json"), "utf8"))

const buf = fs.readFileSync(binPath)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
const parser = new DataflashParser()
parser.processData(ab)

// Run v1 FastLog.js pure calculation functions in an isolated VM context
const v1Source = fs.readFileSync(resolve("..", "FastLog.js"), "utf8")
const cutoff = v1Source.indexOf("function processAlert(")
const v1FunctionsOnly = v1Source.slice(0, cutoff)

const v1Captured = []
const makeFakeEl = (tag = "div") => ({
  tagName: tag.toUpperCase(),
  style: {},
  children: [],
  _innerHTML: "",
  get innerHTML() { return this._innerHTML },
  set innerHTML(v) { this._innerHTML = v },
  appendChild(child) { this.children.push(child); return child },
  cloneNode() { return makeFakeEl(tag) },
  addEventListener() {},
  setAttribute() {},
  getContext() { return null }
})

const v1Context = vm.createContext({
  console,
  Math,
  Number,
  String,
  Array,
  Object,
  Set,
  Map,
  RegExp,
  Error,
  Date,
  JSON,
  parseInt,
  parseFloat,
  isNaN,
  isFinite,
  Uint8Array,
  Float32Array,
  Float64Array,
  window: {
    setFastLogReferenceParams() {},
    addEventListener() {}
  },
  document: {
    createElement: makeFakeEl,
    createTextNode: (t) => ({ textContent: t }),
    getElementById: () => makeFakeEl(),
    querySelector: () => makeFakeEl(),
    addEventListener() {}
  },
  Plotly: { newPlot() {} },
  log: parser
})

// Execute only from `const thresholds = [` onwards to skip top-level DOM event bindings before thresholds?
// Actually FastLog.js starts with `const thresholds = [`! Let's replace window/document event listeners safely or run functions after `function findMessageTimes`
const thresholdsIdx = v1FunctionsOnly.indexOf("const thresholds = [")
const checkThresholdEnd = v1FunctionsOnly.indexOf("async function check_release")
const findMaxPairIdx = v1FunctionsOnly.indexOf("function findMaxPair(")
const helperSlice = [
  v1FunctionsOnly.slice(thresholdsIdx, checkThresholdEnd),
  v1FunctionsOnly.slice(findMaxPairIdx)
].join("\n")

const libFiles = ["Array_Math.js", "Param_Helpers.js", "LogHelpers.js"]
const libCode = libFiles.map((f) => fs.readFileSync(resolve("..", "..", "Libraries", f), "utf8")).join("\n")

vm.runInContext(libCode + "\n" + helperSlice, v1Context)
vm.runInContext(`
  function __captureV1(log) {
    const captured = [];
    const origCheck = checkThreshold;
    const origCheckParam = checkThresholdParam;
    checkThreshold = function(step, champ, value) {
      captured.push({ step, champ, value });
      return origCheck(step, champ, value);
    };
    checkThresholdParam = function(step, champ, value, str) {
      captured.push({ step, champ, value });
      return origCheckParam(step, champ, value, str);
    };

    const msg = log.get("MSG");
    const MSG_time = TimeUS_to_seconds(msg.TimeUS);
    const MSG = msg.Message;
    const tm = findMessageTimes(MSG_time, MSG);
    if (tm["Transition end"] !== "Message non trouvé" && tm["Cruise start"] !== "Message non trouvé" && tm["Transition end"] > tm["Cruise start"]) {
      tm["Cruise start"] = tm["Transition end"];
    }

    print_to(log, tm["VTOL Takeoff"], tm["Transition start"], "to");
    print_la(log, tm["Start full VTOL land"], tm["Throttle disarmed"], "la");
    print_tr(log, tm["Transition start"], tm["Cruise start"], tm["Transition end"], "tr");
    print_ab(log, tm["Start airbrake"], tm["Start full VTOL land"], "ab");
    const [t11, t12, h1, t21, t22, h2] = find_palier(log, tm);
    if (tm["Payload Drop"] === "Message non trouvé") {
      print_re(log, tm["Cruise start"], tm["Start airbrake"], "cr");
      print_pl(log, t21, t22, h2, "pr");
    } else {
      print_re(log, tm["Cruise start"], tm["Payload Drop"], "cr_away");
      print_re(log, tm["Payload Drop"], tm["Start airbrake"], "cr_ret");
      print_pl(log, t11, t12, h1, "pr_away");
      print_pl(log, t21, t22, h2, "pr_ret");
    }
    print_ff(log, tm["VTOL Takeoff"], tm["Throttle disarmed"], "ff");
    try { print_ffh(log, tm["VTOL Takeoff"], tm["Throttle disarmed"], "fh"); } catch {}
    print_ffresp(log, tm["VTOL Takeoff"], tm["Throttle disarmed"], tm["Cruise start"], tm["Start airbrake"], "re");
    print_para(log, tm["VTOL Takeoff"], tm["Throttle disarmed"], "ch");
    return { tm, captured };
  }
`, v1Context)

const v1Out = vm.runInContext("__captureV1(log)", v1Context)
const v2Out = analyzeDataflashLog(parser, {
  profile: quadProfile,
  sections,
  metrics,
  parameterExclusions: exclusions
})

const metricsById = new Map(metrics.metrics.map((m) => [m.id, m]))
const v2BySectionAmKey = new Map()
for (const item of v2Out.metrics) {
  const amKey = metricsById.get(item.metric)?.amKey ?? item.metric
  v2BySectionAmKey.set(`${item.section}\u0000${amKey}`, item)
}

const sectionMap = {
  to: ["to"],
  tr: ["tr"],
  ab: ["ab"],
  cr: ["cr_ret"],
  pr: ["pr_ret"],
  la: ["la"],
  ff: ["ff"],
  fh: ["fh"],
  re: ["re"],
  ch: ["ch"]
}

let exactMatches = 0
let mismatches = []
let missingInV2 = []

for (const entry of v1Out.captured) {
  const targetSections = sectionMap[entry.step] ?? [entry.step]
  for (const sec of targetSections) {
    const v2 = v2BySectionAmKey.get(`${sec}\u0000${entry.champ}`)
    if (!v2) {
      missingInV2.push(`${sec}/${entry.champ}`)
      continue
    }
    const v1Val = entry.value === undefined || entry.value === null || Number.isNaN(entry.value) ? null : Number(entry.value)
    const v2Val = v2.value
    if (v1Val === null && v2Val === null) {
      exactMatches += 1
    } else if (v1Val !== null && v2Val !== null && Math.abs(v1Val - v2Val) <= 1e-5) {
      exactMatches += 1
    } else {
      mismatches.push({ section: sec, amKey: entry.champ, v1: v1Val, v2: v2Val, v2Status: v2.status, reason: v2.reason })
    }
  }
}

console.log(`Log: ${binPath}`)
console.log(`v1 time_mark:`, v1Out.tm)
console.log(`v1 captured entries: ${v1Out.captured.length}`)
console.log(`Exact matches (tol 1e-5): ${exactMatches}`)
console.log(`Missing in v2: ${missingInV2.length}`, missingInV2)
console.log(`Mismatches: ${mismatches.length}`)
console.table(mismatches)
