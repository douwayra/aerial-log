import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const v2Directory = resolve(scriptDirectory, "..")
const rootDirectory = resolve(v2Directory, "..", "..")
const configDirectory = resolve(v2Directory, "config")
const thresholdsPath = resolve(configDirectory, "legacy-thresholds.json")
const sectionsPath = resolve(configDirectory, "sections.json")
const exclusionsPath = resolve(configDirectory, "param-exclusions.json")
const referencePath = resolve(rootDirectory, "FastLog", "references.param")
const octaReferencePath = resolve(configDirectory, "octa-reference.param")
const expectedMetricCount = 110
const expectedTotalMetricCount = 118

const sectionMap = {
  pr: ["pr_away", "pr_ret"],
  to: ["to"],
  la: ["la"],
  tr: ["tr"],
  ab: ["ab"],
  cr: ["cr_away", "cr_ret"],
  ff: ["ff"],
  fh: ["fh"],
  re: ["re"],
  ch: ["ch"],
  pm: ["pm"]
}

const metricAliases = {
  batt0_curr_avg: "bat_cruise_curr_avg",
  batt0_curr_max: "bat_cruise_curr_max",
  batt0_volt_min: "bat_cruise_volt_min",
  batt1_curr_avg: "bat_vtol_curr_avg",
  batt1_curr_max: "bat_vtol_curr_max",
  batt1_volt_min: "bat_vtol_volt_min",
  "batt0+1_consperkm": "bat_combined_consperkm",
  batt0_consperkm: "bat_cruise_consperkm",
  batt0_currTot: "bat_cruise_currtot_max",
  batt1_currTot: "bat_vtol_currtot_max",
  batt0_last_volt: "bat_cruise_last_volt",
  rcou_backC6C8_avg: "rcou_vtol_back_avg",
  rcou_frontC5C7_avg: "rcou_vtol_front_avg",
  rcou_motordeseq_avg: "rcou_vtol_deseq_avg",
  "rcou_|c1|_max": "rcou_ctrl1_extreme",
  "rcou_c2+c4/2_avg": "rcou_ctrl_pair_avg",
  rcou_c1_avg: "rcou_ctrl1_avg",
  ctun_ThO_avg: "ctun_tho_avg",
  ctun_ThO_max: "ctun_tho_max",
  arsp_airspeed_avg: "arsp_pri_spd_avg",
  arsp_airspeed_min: "arsp_pri_spd_min",
  arsp_airspeed_max: "arsp_pri_spd_max",
  "att_|roll|_max": "att_roll_absmax",
  qtun_CRt_avg: "qtun_crt_avg",
  qtun_CRt_max: "qtun_crt_max",
  qtun_CRt_min: "qtun_crt_min",
  qtun_ThO_avg: "qtun_tho_avg",
  qtun_ThO_max: "qtun_tho_max",
  qtun_ThH_est: "qtun_thh_avg"
}

const computedFunctions = new Map([
  ["transition_time", "transition_time"],
  ["transition_alt", "transition_alt"],
  ["arsp_delta_phasebeginning_30s", "arsp_delta"],
  ["arsp_delta_phaseending_30s", "arsp_delta"],
  ["batt0_consperkm", "consperkm"],
  ["batt0+1_consperkm", "consperkm"],
  ["rcou_|c1|_max", "rcou_ctrl1_extreme"],
  ["att_Des-h_max_d", "track_delta"],
  ["ffh_start", "ffh"],
  ["ffh_end", "ffh"],
  ["rfnd_Dist_min", "ffh"],
  ["rfnd_Dist_min_2s", "ffh"],
  ["terr_CHeight_min", "ffh"],
  ["RCIN_C1delta_ms", "ffh"],
  ["RCIN_C2delta_ms", "ffh"],
  ["RCIN_C4delta_ms", "ffh"],
  ["RCIN_C6delta_ms", "ffh"],
  ["RCIN_C7delta_ms", "ffh"],
  ["RCIN_C8delta_ms", "ffh"],
  ["RCIN_C13delta_ms", "ffh"],
  ["att_Des-Pitch_avg", "track_delta"],
  ["att_Des-Pitch_abs_avg", "track_delta"],
  ["att_Des-Pitch_maxdelta", "track_delta"],
  ["att_Des-Roll_avg", "track_delta"],
  ["att_Des-Roll_abs_avg", "track_delta"],
  ["att_Des-Roll_maxdelta", "track_delta"],
  ["att_Des-h_avg", "track_delta"],
  ["att_Des-h_abs_avg", "track_delta"],
  ["att_Des-h_maxdelta", "track_delta"],
  ["att_Des-sp_avg", "track_delta"],
  ["att_Des-sp_abs_avg", "track_delta"],
  ["att_Des-sp_maxdelta", "track_delta"],
  ["att_Des-Yaw_avg", "track_delta"],
  ["att_Des-Yaw_abs_avg", "track_delta"],
  ["att_Des-Yaw_maxdelta", "track_delta"],
  ["tecs_dh_min", "simple"],
  ["xkf1_VD_max", "simple"],
  ["fpar_sinktime_max", "simple"],
  ["para_vtolsink_max", "para"],
  ["para_cvtol_max", "para"],
  ["para_altdelta_max", "para"],
  ["para_calt_max", "para"],
  ["para_xt_max", "para"],
  ["para_cxt_max", "para"],
  ["para_motcur_min", "para"],
  ["para_cmot_max", "para"],
  ["Warnings", "pm_warnings"],
  ["palier_tas", "palier"],
  ["palier_eas", "palier"],
  ["palier_gsp", "palier"],
  ["palier_equivalent2true", "palier"],
  ["aetr_Elev_max", "palier"],
  ["aetr_Elev_avg", "palier"],
  ["att_pitch_avg", "simple"],
  ["att_pitch_max", "simple"],
  ["batt0_curr_avg", "simple"],
  ["ctun_ThO_avg", "simple"],
  ["ctun_ThO_max", "simple"]
])

function metricId(legacyName) {
  if (metricAliases[legacyName]) return metricAliases[legacyName]
  const motorChannel = legacyName.match(/^rcou_C([5-8])_(max|avg)$/)
  if (motorChannel) return `rcou_m${Number(motorChannel[1]) - 4}_${motorChannel[2]}`
  return legacyName
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_")
}

function statistic(legacyName) {
  if (legacyName.endsWith("_min")) return { kind: "min" }
  if (legacyName.endsWith("_max")) return { kind: "max" }
  if (legacyName.endsWith("_avg")) return { kind: "avg" }
  if (legacyName === "batt0_currTot" || legacyName === "batt1_currTot") return { kind: "max" }
  if (legacyName === "batt0_last_volt") return { kind: "last" }
  if (legacyName === "qtun_ThH_est") return { kind: "avg" }
  if (legacyName === "pm_InternalErrors") return { kind: "max" }
  return null
}

function sourceFor(legacyName) {
  let match = legacyName.match(/^batt([01])_(currTot|curr|volt)/)
  if (match) {
    const role = match[1] === "0" ? "bat_cruise" : "bat_vtol"
    const field = match[2] === "volt" ? "Volt" : match[2] === "currTot" ? "CurrTot" : "Curr"
    return { role, field }
  }

  match = legacyName.match(/^rcou_C([5-8])_(?:max|avg)$/)
  if (match) {
    return { role: `vtol_m${Number(match[1]) - 4}`, field: "Output" }
  }
  match = legacyName.match(/^qtun_(CRt|ThO)_(?:min|max|avg)$/)
  if (match) return { message: "QTUN", instance: null, field: match[1] }
  if (legacyName === "qtun_ThH_est") return { message: "QTUN", instance: null, field: "ThH" }
  if (legacyName === "aetr_Elev_max" || legacyName === "aetr_Elev_avg") {
    return { message: "AETR", instance: null, field: "Elev" }
  }
  if (legacyName === "att_pitch_avg" || legacyName === "att_pitch_max") {
    return { message: "ATT", instance: null, field: "Pitch" }
  }
  if (legacyName === "att_roll_avg") return { message: "ATT", instance: null, field: "Roll" }
  if (legacyName === "batt0_curr_avg" || legacyName === "batt0_curr_max") {
    return { role: "bat_cruise", field: "Curr" }
  }
  if (legacyName === "ctun_ThO_avg" || legacyName === "ctun_ThO_max") {
    return { message: "CTUN", instance: null, field: "ThO" }
  }
  if (/^arsp_airspeed_(?:avg|min|max)$/.test(legacyName)) {
    return { role: "arsp_pri", field: "Airspeed" }
  }
  match = legacyName.match(/^gps([01])_sats_min$/)
  if (match) return { role: match[1] === "0" ? "gps_pri" : "gps_sec", field: "NSats" }
  match = legacyName.match(/^vibe_([XYZ])_max$/)
  if (match) return { message: "VIBE", instance: 0, field: `Vibe${match[1]}` }
  match = legacyName.match(/^vibe0_Vibe([XYZ])_max$/)
  if (match) return { message: "VIBE", instance: 0, field: `Vibe${match[1]}` }
  if (legacyName === "rcou_c1_avg") return { role: "ctrl_1", field: "Output" }
  if (legacyName === "rcou_c2+c4/2_avg") return { role: "ctrl_pair", field: "Output" }
  match = legacyName.match(/^batt([01])_(?:curr|max)$/)
  if (match) return { role: match[1] === "0" ? "bat_cruise" : "bat_vtol", field: "Curr" }
  if (/^batt[01]_(?:currTot|last_volt|consperkm)$/.test(legacyName)) {
    return { role: legacyName.startsWith("batt0") ? "bat_cruise" : "bat_vtol", field: legacyName.includes("volt") ? "Volt" : "CurrTot" }
  }
  if (legacyName === "pm_load_max") return { message: "PM", instance: null, field: "Load" }
  if (legacyName === "pm_InternalErrors") return { message: "PM", instance: null, field: "IntE" }
  match = legacyName.match(/^powr_(Vcc|Vservo)_(?:min|avg)$/)
  if (match) return { message: "POWR", instance: null, field: match[1] === "Vcc" ? "Vcc" : "VServo" }
  match = legacyName.match(/^XKF4_(SV|SP|SH|SM|SVT)_max$/)
  if (match) return { message: "XKF4", instance: 0, field: match[1] }
  if (legacyName === "arspd0_Temp_max") return { role: "arsp_sec", field: "Temp" }
  if (legacyName === "tecs_dh_min") return { message: "TECS", instance: null, field: "dh" }
  if (legacyName === "xkf1_VD_max") return { message: "XKF1", instance: 0, field: "VD" }
  if (legacyName === "fpar_sinktime_max") return { message: "FPAR", instance: null, field: "sink_time" }
  return null
}

function metricDefinition(legacyName, sections) {
  const id = metricId(legacyName)
  const common = {
    id,
    label: id.replace(/_/g, " "),
    amKey: legacyName,
    sections,
    decimals: 2
  }

  if (legacyName === "rcou_backC6C8_avg" || legacyName === "rcou_frontC5C7_avg") {
    return {
      ...common,
      kind: "group",
      source: { role: legacyName === "rcou_backC6C8_avg" ? "vtol_back" : "vtol_front", field: "Output" },
      stat: { kind: "avg" },
      groupAgg: "avg"
    }
  }
  if (legacyName === "rcou_motordeseq_avg") {
    return {
      ...common,
      kind: "formula",
      expr: "(rcou_vtol_back_avg - rcou_vtol_front_avg) / 2"
    }
  }
  if (legacyName === "rcou_c2+c4/2_avg") {
    return {
      ...common,
      kind: "group",
      source: { role: "ctrl_pair", field: "Output" },
      stat: { kind: "avg" },
      groupAgg: "avg"
    }
  }
  if (legacyName === "att_|roll|_max") {
    return {
      ...common,
      kind: "simple",
      source: { message: "ATT", instance: null, field: "Roll" },
      stat: { kind: "absmax" }
    }
  }
  if (legacyName === "pm_load_max") {
    return {
      ...common,
      kind: "simple",
      source: { message: "PM", instance: null, field: "Load" },
      stat: { kind: "max" },
      scale: 0.1,
      unit: "%"
    }
  }

  const fn = computedFunctions.get(legacyName)
  if (fn && fn !== "simple") return { ...common, kind: "computed", fn }

  const source = sourceFor(legacyName)
  const stat = statistic(legacyName)
  if (!source || !stat) {
    throw new Error(`No metric mapping is defined for legacy metric "${legacyName}".`)
  }
  return {
    ...common,
    kind: "simple",
    source,
    stat
  }
}

function parameterReferenceMap(text, exclusions) {
  const references = {}
  for (const [lineNumber, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const [name, ...rawValues] = line.split(",").map((value) => value.trim())
    if (!name || rawValues.length === 0) {
      throw new Error(`Invalid reference parameter at line ${lineNumber + 1}.`)
    }
    if (Object.hasOwn(references, name)) {
      throw new Error(`Duplicate reference parameter "${name}" at line ${lineNumber + 1}.`)
    }
    const values = rawValues.map(Number)
    if (values.some((value) => !Number.isFinite(value))) {
      throw new Error(`Invalid numeric reference for parameter "${name}" at line ${lineNumber + 1}.`)
    }
    const excluded = exclusions.some((exclusion) => exclusion.patterns.some((pattern) => {
      const regex = new RegExp(`^${pattern.split("*").map((part) =>
        part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      ).join(".*")}$`, "i")
      return regex.test(name)
    }))
    if (excluded) references[name] = { mode: "ignore" }
    else if (values.length === 1) references[name] = { mode: "exact", value: values[0] }
    else references[name] = { mode: "list", values }
  }
  return references
}

const inventory = JSON.parse(await readFile(thresholdsPath, "utf8"))
const sectionConfiguration = JSON.parse(await readFile(sectionsPath, "utf8"))
const exclusions = JSON.parse(await readFile(exclusionsPath, "utf8"))
const referenceText = await readFile(referencePath, "utf8")
const octaReferenceText = await readFile(octaReferencePath, "utf8")
if (!Array.isArray(inventory.thresholds) || inventory.thresholds.length !== 162) {
  throw new Error("The generated legacy threshold inventory must contain exactly 162 rows.")
}

const metricSections = new Map()
for (const threshold of inventory.thresholds) {
  const mappedSections = sectionMap[threshold.section]
  if (!mappedSections) throw new Error(`No v2 section mapping exists for "${threshold.section}".`)
  const id = metricId(threshold.metric)
  const current = metricSections.get(id) ?? new Set()
  for (const section of mappedSections) current.add(section)
  metricSections.set(id, current)
}

const verticalOnlyMetricIds = new Set([
  "bat_vtol_volt_min",
  "bat_vtol_curr_max",
  "bat_vtol_curr_avg",
  "rcou_vtol_front_avg",
  "rcou_vtol_back_avg",
  "rcou_vtol_deseq_avg",
  "qtun_crt_max",
  "qtun_crt_min",
  "qtun_tho_avg"
])

const metrics = [...metricSections.entries()].map(([id, sections]) => {
  const legacyName = inventory.thresholds.find((row) => metricId(row.metric) === id).metric
  const sectionSet = new Set(sections)
  if (verticalOnlyMetricIds.has(id)) {
    sectionSet.add("vclimb")
    sectionSet.add("vdesc")
  }
  return metricDefinition(legacyName, [...sectionSet])
})
if (metrics.length !== expectedMetricCount) {
  throw new Error(`Expected ${expectedMetricCount} unique metrics, generated ${metrics.length}.`)
}

const v2Metrics = [
  {
    id: "lane_switch",
    label: "Changements de lane EKF",
    kind: "computed",
    fn: "lane_switch",
    unit: "",
    decimals: 0,
    sections: ["ff"],
    description: "Nombre d'occurrences du repère lane switch durant le vol complet."
  },
  {
    id: "esc_vtol_temp_max",
    label: "Température max ESC VTOL",
    kind: "group",
    source: { role: "esc_vtol", field: "Temp" },
    stat: { kind: "max" },
    groupAgg: "max",
    unit: "°C",
    decimals: 1,
    sections: ["to", "la", "ff", "vclimb", "vdesc"],
    description: "Température maximale mesurée sur les ESC DroneCAN VTOL."
  },
  {
    id: "esc_vtol_curr_max",
    label: "Courant max ESC VTOL",
    kind: "group",
    source: { role: "esc_vtol", field: "Curr" },
    stat: { kind: "max" },
    groupAgg: "max",
    unit: "A",
    decimals: 1,
    sections: ["to", "tr", "la", "vclimb", "vdesc"],
    description: "Courant maximal par ESC DroneCAN VTOL."
  },
  {
    id: "esc_vtol_rpm_spread",
    label: "Dispersion RPM ESC VTOL",
    kind: "group",
    source: { role: "esc_vtol", field: "RPM" },
    stat: { kind: "avg" },
    groupAgg: "spread",
    unit: "RPM",
    decimals: 0,
    sections: ["to", "la"],
    description: "Écart max − min des régimes moyens entre ESC VTOL."
  },
  {
    id: "esc_vtol_err_count",
    label: "Erreurs max ESC VTOL",
    kind: "group",
    source: { role: "esc_vtol", field: "Err" },
    stat: { kind: "max" },
    groupAgg: "max",
    unit: "",
    decimals: 0,
    sections: ["ff"],
    description: "Nombre maximal d'erreurs rapportées par les ESC DroneCAN VTOL."
  },
  {
    id: "rcou_vtol_upper_avg",
    label: "Moyenne moteurs VTOL hauts",
    kind: "group",
    source: { role: "vtol_upper", field: "Output" },
    stat: { kind: "avg" },
    groupAgg: "avg",
    unit: "µs",
    decimals: 0,
    sections: ["to", "la"],
    description: "Sortie PWM moyenne des moteurs VTOL supérieurs (coaxial)."
  },
  {
    id: "rcou_vtol_lower_avg",
    label: "Moyenne moteurs VTOL bas",
    kind: "group",
    source: { role: "vtol_lower", field: "Output" },
    stat: { kind: "avg" },
    groupAgg: "avg",
    unit: "µs",
    decimals: 0,
    sections: ["to", "la"],
    description: "Sortie PWM moyenne des moteurs VTOL inférieurs (coaxial)."
  },
  {
    id: "rcou_coax_deseq_avg",
    label: "Déséquilibre coaxial haut/bas",
    kind: "formula",
    expr: "(rcou_vtol_upper_avg - rcou_vtol_lower_avg) / 2",
    unit: "µs",
    decimals: 1,
    sections: ["to", "la"],
    description: "Demi-écart moyen entre moteurs VTOL supérieurs et inférieurs."
  }
]

const allMetrics = [...metrics, ...v2Metrics]
if (allMetrics.length !== expectedTotalMetricCount) {
  throw new Error(`Expected ${expectedTotalMetricCount} total metrics, generated ${allMetrics.length}.`)
}
if (new Set(allMetrics.map((metric) => metric.id)).size !== allMetrics.length) {
  throw new Error("Metric identifiers collide after v2 normalization.")
}

const verticalCriteria = [
  { section: "vclimb", metric: "bat_vtol_volt_min", min: 43, max: null, enabled: true, severity: "ALERT" },
  { section: "vclimb", metric: "bat_vtol_curr_max", min: null, max: 250, enabled: true, severity: "ALERT" },
  { section: "vclimb", metric: "bat_vtol_curr_avg", min: 40, max: 185, enabled: true, severity: "ALERT" },
  { section: "vclimb", metric: "rcou_vtol_front_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT" },
  { section: "vclimb", metric: "rcou_vtol_back_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT" },
  { section: "vclimb", metric: "rcou_vtol_deseq_avg", min: -100, max: 200, enabled: true, severity: "ALERT" },
  { section: "vclimb", metric: "qtun_crt_max", min: null, max: 5, enabled: true, severity: "ALERT" },
  { section: "vclimb", metric: "qtun_tho_avg", min: 0.25, max: 0.65, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "bat_vtol_volt_min", min: 42, max: null, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "bat_vtol_curr_max", min: null, max: 250, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "bat_vtol_curr_avg", min: 30, max: 185, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "rcou_vtol_front_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "rcou_vtol_back_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "rcou_vtol_deseq_avg", min: -100, max: 200, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "qtun_crt_min", min: -5, max: null, enabled: true, severity: "ALERT" },
  { section: "vdesc", metric: "qtun_tho_avg", min: 0.25, max: 0.65, enabled: true, severity: "ALERT" }
]

const sectionOrder = new Map(sectionConfiguration.sections.map((section) => [section.id, section.order]))
const migratedCriteria = inventory.thresholds.flatMap((threshold) => {
  const id = metricId(threshold.metric)
  return sectionMap[threshold.section].map((section) => ({
    section,
    metric: id,
    min: threshold.min,
    max: threshold.max,
    enabled: true,
    severity: "ALERT"
  }))
})
if (migratedCriteria.length !== 194) {
  throw new Error(`Expected 194 migrated profile criteria, generated ${migratedCriteria.length}.`)
}
const criteria = [...migratedCriteria, ...verticalCriteria].sort((left, right) =>
  sectionOrder.get(left.section) - sectionOrder.get(right.section) ||
  left.metric.localeCompare(right.metric)
)

const references = parameterReferenceMap(referenceText, exclusions)
const qFrameClass = references.Q_FRAME_CLASS?.value
if (typeof qFrameClass !== "number") {
  throw new Error("Q_FRAME_CLASS must be present as a single value in references.param.")
}

const profile = {
  id: "vtol_quad_can",
  name: "VTOL Quad CAN",
  description: "Seuils FastLog v1 migrés. L’association de ces seuils au profil Quad reste à confirmer (PO-1).",
  frame: { vtolMotors: 4, layout: "quad_x", qFrameClass },
  firmware: "ArduPlane 4.5.7",
  version: 1,
  changelog: [{
    version: 1,
    date: "2026-12-16",
    author: "FastLog",
    summary: "Migration du profil historique S330 Companion."
  }],
  roles: {
    bat_cruise: { kind: "instance", message: "BAT", instance: 0 },
    bat_vtol: { kind: "instance", message: "BAT", instance: 1 },
    arsp_pri: { kind: "instance", message: "ARSP", instance: 1 },
    arsp_sec: { kind: "instance", message: "ARSP", instance: 0 },
    gps_pri: { kind: "instance", message: "GPS", instance: 0 },
    gps_sec: { kind: "instance", message: "GPS", instance: 1 },
    rfnd_main: { kind: "instance", message: "RFND", instance: 0 },
    vtol_all: { kind: "channels", message: "RCOU", instance: null, channels: ["C5", "C6", "C7", "C8"] },
    vtol_m1: { kind: "channels", message: "RCOU", instance: null, channels: ["C5"] },
    vtol_m2: { kind: "channels", message: "RCOU", instance: null, channels: ["C6"] },
    vtol_m3: { kind: "channels", message: "RCOU", instance: null, channels: ["C7"] },
    vtol_m4: { kind: "channels", message: "RCOU", instance: null, channels: ["C8"] },
    vtol_front: { kind: "channels", message: "RCOU", instance: null, channels: ["C5", "C7"] },
    vtol_back: { kind: "channels", message: "RCOU", instance: null, channels: ["C6", "C8"] },
    ctrl_1: { kind: "channels", message: "RCOU", instance: null, channels: ["C1"] },
    ctrl_pair: { kind: "channels", message: "RCOU", instance: null, channels: ["C2", "C4"] }
  },
  sectionsEnabled: [
    "to", "tr", "cr_away", "cr_ret", "pr_away", "pr_ret", "ab", "la",
    "ff", "fh", "re", "ch", "pm", "vclimb", "vdesc"
  ],
  markerOverrides: {},
  criteria,
  referenceParams: references
}

const octaCriteria = [
  ...criteria,
  { section: "to", metric: "esc_vtol_temp_max", min: null, max: 85, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "la", metric: "esc_vtol_temp_max", min: null, max: 85, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "ff", metric: "esc_vtol_temp_max", min: null, max: 85, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "to", metric: "esc_vtol_curr_max", min: null, max: 80, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "tr", metric: "esc_vtol_curr_max", min: null, max: 80, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "la", metric: "esc_vtol_curr_max", min: null, max: 80, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "to", metric: "esc_vtol_rpm_spread", min: null, max: 1500, enabled: true, severity: "WARN", note: "Dispersion RPM" },
  { section: "la", metric: "esc_vtol_rpm_spread", min: null, max: 1500, enabled: true, severity: "WARN", note: "Dispersion RPM" },
  { section: "ff", metric: "esc_vtol_err_count", min: null, max: 1, enabled: true, severity: "ALERT", note: "Erreurs ESC" },
  { section: "to", metric: "rcou_vtol_upper_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT", note: "Coax haut" },
  { section: "la", metric: "rcou_vtol_upper_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT", note: "Coax haut" },
  { section: "to", metric: "rcou_vtol_lower_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT", note: "Coax bas" },
  { section: "la", metric: "rcou_vtol_lower_avg", min: 1150, max: 1850, enabled: true, severity: "ALERT", note: "Coax bas" },
  { section: "to", metric: "rcou_coax_deseq_avg", min: -100, max: 150, enabled: true, severity: "WARN", note: "haut-bas" },
  { section: "la", metric: "rcou_coax_deseq_avg", min: -100, max: 150, enabled: true, severity: "WARN", note: "haut-bas" },
  { section: "vclimb", metric: "esc_vtol_temp_max", min: null, max: 85, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "vdesc", metric: "esc_vtol_temp_max", min: null, max: 85, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "vclimb", metric: "esc_vtol_curr_max", min: null, max: 80, enabled: true, severity: "ALERT", note: "DroneCAN ESC" },
  { section: "vdesc", metric: "esc_vtol_curr_max", min: null, max: 80, enabled: true, severity: "ALERT", note: "DroneCAN ESC" }
].sort((left, right) =>
  sectionOrder.get(left.section) - sectionOrder.get(right.section) ||
  left.metric.localeCompare(right.metric)
)

const octaReferences = parameterReferenceMap(octaReferenceText, exclusions)
octaReferences.Q_FRAME_CLASS = { mode: "exact", value: 4 }

const octaProfile = {
  id: "vtol_octa_coax_can",
  name: "VTOL Octa coaxial CAN",
  description: "Profil initial VTOL Octa coaxial (8 moteurs DroneCAN). À affiner avec les paramètres réels (§16 L6).",
  frame: { vtolMotors: 8, layout: "octa_coax", qFrameClass: 4 },
  firmware: "ArduPlane 4.5.7",
  version: 1,
  changelog: [{
    version: 1,
    date: "2026-12-16",
    author: "FastLog",
    summary: "Création du profil initial VTOL Octa coaxial CAN (copie Profil A + métriques DroneCAN/coax)."
  }],
  roles: {
    bat_cruise: { kind: "instance", message: "BAT", instance: 0 },
    bat_vtol: { kind: "instance", message: "BAT", instance: 1 },
    arsp_pri: { kind: "instance", message: "ARSP", instance: 0 },
    arsp_sec: { kind: "instance", message: "ARSP", instance: 1 },
    gps_pri: { kind: "instance", message: "GPS", instance: 0 },
    gps_sec: { kind: "instance", message: "GPS", instance: 1 },
    rfnd_main: { kind: "instance", message: "RFND", instance: 0 },
    vtol_all: {
      kind: "channels",
      message: "RCOU",
      instance: null,
      channels: ["C5", "C6", "C7", "C8", "C15", "C16", "C17", "C18"]
    },
    vtol_m1: { kind: "channels", message: "RCOU", instance: null, channels: ["C5"] },
    vtol_m2: { kind: "channels", message: "RCOU", instance: null, channels: ["C6"] },
    vtol_m3: { kind: "channels", message: "RCOU", instance: null, channels: ["C7"] },
    vtol_m4: { kind: "channels", message: "RCOU", instance: null, channels: ["C8"] },
    vtol_m5: { kind: "channels", message: "RCOU", instance: null, channels: ["C15"] },
    vtol_m6: { kind: "channels", message: "RCOU", instance: null, channels: ["C16"] },
    vtol_m7: { kind: "channels", message: "RCOU", instance: null, channels: ["C17"] },
    vtol_m8: { kind: "channels", message: "RCOU", instance: null, channels: ["C18"] },
    vtol_front: { kind: "channels", message: "RCOU", instance: null, channels: ["C5", "C7", "C15", "C17"] },
    vtol_back: { kind: "channels", message: "RCOU", instance: null, channels: ["C6", "C8", "C16", "C18"] },
    vtol_upper: { kind: "channels", message: "RCOU", instance: null, channels: ["C5", "C6", "C7", "C8"] },
    vtol_lower: { kind: "channels", message: "RCOU", instance: null, channels: ["C15", "C16", "C17", "C18"] },
    esc_vtol: { kind: "instances", message: "ESC", instances: [4, 5, 6, 7, 14, 15, 16, 17] },
    ctrl_1: { kind: "channels", message: "RCOU", instance: null, channels: ["C2"] },
    ctrl_pair: { kind: "channels", message: "RCOU", instance: null, channels: ["C4", "C9"] }
  },
  sectionsEnabled: [
    "to", "tr", "cr_away", "cr_ret", "pr_away", "pr_ret", "ab", "la",
    "ff", "fh", "re", "ch", "pm", "vclimb", "vdesc"
  ],
  markerOverrides: {},
  criteria: octaCriteria,
  referenceParams: octaReferences
}

const metricsPath = resolve(configDirectory, "metrics.json")
const profilesDirectory = resolve(v2Directory, "profiles")
await mkdir(profilesDirectory, { recursive: true })
await writeFile(metricsPath, `${JSON.stringify({ metrics: allMetrics }, null, 2)}\n`, "utf8")
await writeFile(
  resolve(profilesDirectory, "vtol_quad_can.json"),
  `${JSON.stringify(profile, null, 2)}\n`,
  "utf8"
)
await writeFile(
  resolve(profilesDirectory, "vtol_octa_coax_can.json"),
  `${JSON.stringify(octaProfile, null, 2)}\n`,
  "utf8"
)
console.log(`Generated ${allMetrics.length} metrics, ${criteria.length} Quad criteria, and ${octaCriteria.length} Octa criteria.`)
