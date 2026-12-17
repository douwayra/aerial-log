import { calculateStatistic } from "./metric-engine.js"
import type {
  ComputedMetricContext,
  ComputedMetricFunction,
  ComputedMetricRegistry
} from "./metric-engine.js"
import { resolveMetricSources } from "../roles/role-resolver.js"
import type {
  MetricComputedValue,
  SectionWindow,
  TimeSample
} from "../types.js"

const noValue = (roleAvailable = true): MetricComputedValue => ({
  value: null,
  nSamples: 0,
  roleAvailable
})

function measured(value: number | null, nSamples: number, roleAvailable = true): MetricComputedValue {
  return { value, nSamples, roleAvailable }
}

function withBounds(section: SectionWindow, start: number, end: number): SectionWindow {
  return { ...section, start, end }
}

function inWindow(samples: readonly TimeSample[], section: SectionWindow): TimeSample[] {
  if (section.start === null || section.end === null) return []
  return samples.filter((sample) =>
    sample.time >= section.start! && sample.time <= section.end!
  )
}

function read(
  context: ComputedMetricContext,
  message: string,
  instance: number | null,
  field: string
): readonly TimeSample[] {
  return context.data.readSeries(message, instance, field) ?? []
}

function readRole(
  context: ComputedMetricContext,
  role: string,
  field: string
): { available: boolean; series: readonly TimeSample[] } {
  const sources = resolveMetricSources({ role, field }, context.roles)
  if (!sources) return { available: false, series: [] }
  const series = sources.flatMap((source) =>
    context.data.readSeries(source.message, source.instance, source.field) ?? []
  )
  return { available: true, series }
}

function statistic(
  samples: readonly TimeSample[],
  kind: "min" | "max" | "avg" | "range",
  section: SectionWindow
): MetricComputedValue {
  return calculateStatistic(samples, { kind }, section)
}

function markerTime(context: ComputedMetricContext, id: string): number | null {
  return context.markers[id]?.time ?? null
}

function pairSeries(
  left: readonly TimeSample[],
  right: readonly TimeSample[]
): Array<{ time: number; left: number; right: number }> {
  const rightByTime = new Map<number, number[]>()
  for (const sample of right) {
    const values = rightByTime.get(sample.time) ?? []
    values.push(sample.value)
    rightByTime.set(sample.time, values)
  }
  const paired: Array<{ time: number; left: number; right: number }> = []
  for (const sample of left) {
    const matches = rightByTime.get(sample.time)
    const value = matches?.shift()
    if (value !== undefined) paired.push({ time: sample.time, left: sample.value, right: value })
  }
  return paired
}

function deltaValues(
  actual: readonly TimeSample[],
  desired: readonly TimeSample[],
  section: SectionWindow,
  kind: "avg" | "abs_avg" | "maxdelta" | "max_d" | "max_abs"
): MetricComputedValue {
  const deltas = pairSeries(actual, desired)
    .filter((sample) =>
      section.start !== null &&
      section.end !== null &&
      sample.time >= section.start &&
      sample.time <= section.end
    )
    .map((sample) => sample.right - sample.left)
  if (deltas.length === 0) return noValue()

  if (kind === "avg") {
    return measured(deltas.reduce((sum, value) => sum + value, 0) / deltas.length, deltas.length)
  }
  if (kind === "abs_avg") {
    return measured(deltas.reduce((sum, value) => sum + Math.abs(value), 0) / deltas.length, deltas.length)
  }
  if (kind === "max_abs") {
    return measured(Math.max(...deltas.map(Math.abs)), deltas.length)
  }
  // Matches v1 findDeltas(): IIR low-pass (alpha = 0.05) on |delta| before taking max
  let lowpass = 0
  let maxLowpass = Number.NEGATIVE_INFINITY
  for (const delta of deltas) {
    lowpass = 0.95 * lowpass + 0.05 * Math.abs(delta)
    if (lowpass > maxLowpass) maxLowpass = lowpass
  }
  return measured(maxLowpass, deltas.length)
}

function trackDelta(
  context: ComputedMetricContext,
  windowOverride?: SectionWindow
): MetricComputedValue {
  const name = context.metric.amKey ?? ""
  const match = name.match(/^att_Des-(Pitch|Roll|Yaw|h|sp)_/)
  if (!match) throw new Error(`Unknown tracking metric "${name}".`)

  const axis = match[1]!
  let message: string
  let actualField: string
  let desiredField: string
  if (axis === "Pitch" || axis === "Roll" || axis === "Yaw") {
    message = "ATT"
    actualField = axis
    desiredField = `Des${axis}`
  } else {
    message = "TECS"
    actualField = axis
    desiredField = axis === "h" ? "hdem" : "spdem"
  }

  let section = windowOverride ?? context.section
  if (!windowOverride && name === "att_Des-h_max_d") {
    const plateau = plateauWindow(context)
    if (!plateau) return noValue()
    section = plateau
  }
  if (!windowOverride && (axis === "h" || axis === "sp")) {
    const start = markerTime(context, "cruise_start")
    const end = markerTime(context, "airbrake")
    if (start !== null && end !== null && start < end) {
      section = withBounds(section, start, end)
    }
  }
  const suffix = name.endsWith("_abs_avg")
    ? "abs_avg"
    : name.endsWith("_avg")
      ? "avg"
      : name.endsWith("_maxdelta")
        ? "maxdelta"
        : "max_d"
  return deltaValues(
    read(context, message, null, actualField),
    read(context, message, null, desiredField),
    section,
    suffix
  )
}

function plateauWindow(context: ComputedMetricContext): SectionWindow | null {
  const { start, end } = context.section
  if (start === null || end === null || start >= end) return null
  const threshold = context.plateauThreshold ?? 0.1
  const timeSeries = read(context, "TECS", null, "dhdem")
    .filter((sample) => sample.time >= start && sample.time <= end)
  let bestStart: number | null = null
  let bestEnd: number | null = null
  let currentStart: number | null = null
  let currentEnd: number | null = null

  for (const sample of timeSeries) {
    if (Math.abs(sample.value) < threshold) {
      if (currentStart === null) currentStart = sample.time
      currentEnd = sample.time
      if (
        bestStart === null ||
        currentEnd - currentStart > bestEnd! - bestStart
      ) {
        bestStart = currentStart
        bestEnd = currentEnd
      }
    } else {
      currentStart = null
      currentEnd = null
    }
  }
  if (bestStart === null || bestEnd === null || bestStart >= bestEnd) return null
  return withBounds(context.section, bestStart, bestEnd)
}

const palier: ComputedMetricFunction = (context) => {
  const section = plateauWindow(context)
  if (!section) return noValue()
  const name = context.metric.amKey ?? ""
  if (name === "att_Des-h_max_d") return trackDelta(context, section)

  const sourceByMetric: Record<string, { role?: string; message?: string; field: string; stat: "avg" | "max" }> = {
    palier_tas: { message: "TECS", field: "spdem", stat: "avg" },
    palier_eas: { role: "arsp_pri", field: "Airspeed", stat: "avg" },
    palier_gsp: { role: "gps_pri", field: "Spd", stat: "avg" },
    palier_equivalent2true: { message: "CTUN", field: "E2T", stat: "avg" },
    aetr_Elev_avg: { message: "AETR", field: "Elev", stat: "avg" },
    aetr_Elev_max: { message: "AETR", field: "Elev", stat: "max" },
    att_pitch_avg: { message: "ATT", field: "Pitch", stat: "avg" },
    att_pitch_max: { message: "ATT", field: "Pitch", stat: "max" },
    batt0_curr_avg: { role: "bat_cruise", field: "Curr", stat: "avg" },
    ctun_ThO_avg: { message: "CTUN", field: "ThO", stat: "avg" },
    ctun_ThO_max: { message: "CTUN", field: "ThO", stat: "max" }
  }
  const source = sourceByMetric[name]
  if (!source) throw new Error(`Unknown plateau metric "${name}".`)
  const input = source.role
    ? readRole(context, source.role, source.field)
    : {
        available: true,
        series: read(context, source.message!, null, source.field)
      }
  if (!input.available) return noValue(false)
  return statistic(input.series, source.stat, section)
}

const transitionTime: ComputedMetricFunction = (context) => {
  const start = markerTime(context, "transition_start")
  const end = markerTime(context, "transition_end")
  if (start === null || end === null || end < start) return noValue()
  return measured(end - start, 1)
}

const transitionAltitude: ComputedMetricFunction = (context) => {
  const start = markerTime(context, "transition_start")
  if (start === null) return noValue()
  const source = readRole(context, "rfnd_main", "Dist")
  if (!source.available) return noValue(false)
  const sample = source.series.find((item) => item.time >= start)
  return sample ? measured(sample.value, 1) : noValue()
}

const arspDelta: ComputedMetricFunction = (context) => {
  const isBeginning = context.metric.amKey?.includes("phasebeginning") ?? false
  if (context.section.start === null || context.section.end === null) return noValue()
  const start = isBeginning ? context.section.start : context.section.end - 30
  const end = isBeginning ? context.section.start + 30 : context.section.end
  const primary = readRole(context, "arsp_pri", "Airspeed")
  const secondary = readRole(context, "arsp_sec", "Airspeed")
  if (!primary.available || !secondary.available) return noValue(false)
  const window = withBounds(context.section, start, end)
  const primaryAverage = statistic(primary.series, "avg", window)
  const secondaryAverage = statistic(secondary.series, "avg", window)
  if (primaryAverage.value === null || secondaryAverage.value === null) return noValue()
  return measured(
    primaryAverage.value - secondaryAverage.value,
    Math.min(primaryAverage.nSamples, secondaryAverage.nSamples)
  )
}

const motorControlExtreme: ComputedMetricFunction = (context) => {
  const sectionSamples = inWindow(read(context, "RCOU", null, "C1"), context.section)
  if (sectionSamples.length === 0) return noValue()
  const minimum = Math.min(...sectionSamples.map((sample) => sample.value))
  const maximum = Math.max(...sectionSamples.map((sample) => sample.value))
  const value = Math.abs(1500 - minimum) > Math.abs(maximum - 1500) ? minimum : maximum
  return measured(value, sectionSamples.length)
}

const consumptionPerKilometer: ComputedMetricFunction = (context) => {
  const combined = context.metric.amKey === "batt0+1_consperkm"
  if (
    context.section.start === null ||
    context.section.end === null ||
    context.section.end <= context.section.start
  ) return noValue()

  const battery0Total = readRole(context, "bat_cruise", "CurrTot")
  const battery0Current = readRole(context, "bat_cruise", "Curr")
  const gps = readRole(context, "gps_pri", "Spd")
  if (!battery0Total.available || !battery0Current.available || !gps.available) {
    return noValue(false)
  }
  const total0 = statistic(battery0Total.series, "max", context.section)
  const current0 = statistic(battery0Current.series, "avg", context.section)
  const speed = statistic(gps.series, "avg", context.section)
  if (total0.value === null || current0.value === null || speed.value === null || speed.value <= 0) {
    return noValue()
  }

  let total = total0.value
  let sampleCount = Math.min(total0.nSamples, current0.nSamples, speed.nSamples)
  if (combined) {
    const battery1Total = readRole(context, "bat_vtol", "CurrTot")
    const battery1Current = readRole(context, "bat_vtol", "Curr")
    if (!battery1Total.available || !battery1Current.available) return noValue(false)
    const total1 = statistic(battery1Total.series, "max", context.section)
    const current1 = statistic(battery1Current.series, "avg", context.section)
    if (
      total1.value === null ||
      current1.value === null ||
      (total0.value === 0 && current0.value > 0) ||
      (total1.value === 0 && current1.value > 0)
    ) return noValue()
    total += total1.value
    sampleCount = Math.min(sampleCount, total1.nSamples, current1.nSamples)
  }

  const distanceKm = speed.value * (context.section.end - context.section.start) / 1000
  if (distanceKm <= 0) return noValue()
  return measured(total / distanceKm, sampleCount)
}

function farFromHomeWindow(context: ComputedMetricContext): {
  start: number
  end: number
  nSamples: number
} | null {
  const north = read(context, "XKF1", 0, "PN")
  const east = read(context, "XKF1", 0, "PE")
  const positions = pairSeries(north, east)
    .filter((sample) =>
      context.section.start !== null &&
      context.section.end !== null &&
      sample.time >= context.section.start &&
      sample.time <= context.section.end &&
    Math.hypot(sample.left, sample.right) >= 5000
    )
  if (positions.length === 0) return null
  return {
    start: positions[0]!.time,
    end: positions[positions.length - 1]!.time,
    nSamples: positions.length
  }
}

function minDistanceOverTwoSeconds(
  samples: readonly TimeSample[],
  start: number,
  end: number
): MetricComputedValue {
  const first = samples.findIndex((sample) => sample.time >= start)
  if (first < 0) return noValue()
  let last = samples.length - 1
  while (last >= 0 && samples[last]!.time > end) last -= 1
  if (first > last) return noValue()

  let minimum = Number.POSITIVE_INFINITY
  for (let index = first; index <= last; index += 1) {
    const anchor = samples[index]!
    const third = samples[index + 2]
    if (third === undefined || anchor.value >= 150 || third.value >= 150) continue
    for (let candidate = index; candidate <= last; candidate += 1) {
      const sample = samples[candidate]!
      if (sample.time > anchor.time + 2) break
      if (sample.value > 5) minimum = Math.min(minimum, sample.value)
    }
  }
  return Number.isFinite(minimum) ? measured(minimum, last - first + 1) : noValue()
}

const farFromHome: ComputedMetricFunction = (context) => {
  const window = farFromHomeWindow(context)
  const name = context.metric.amKey ?? ""
  if (name === "ffh_start") return window ? measured(window.start, window.nSamples) : noValue()
  if (name === "ffh_end") return window ? measured(window.end, window.nSamples) : noValue()
  if (!window) return noValue()
  const section = withBounds(context.section, window.start, window.end)

  if (name === "rfnd_Dist_min") {
    const source = readRole(context, "rfnd_main", "Dist")
    if (!source.available) return noValue(false)
    return statistic(source.series, "min", section)
  }
  if (name === "rfnd_Dist_min_2s") {
    const source = readRole(context, "rfnd_main", "Dist")
    if (!source.available) return noValue(false)
    return minDistanceOverTwoSeconds(source.series, window.start, window.end)
  }
  if (name === "terr_CHeight_min") {
    return statistic(read(context, "TERR", null, "CHeight"), "min", section)
  }
  const channel = name.match(/^RCIN_C(\d+)delta_ms$/)
  if (channel) {
    return statistic(read(context, "RCIN", null, `C${channel[1]}`), "range", section)
  }
  throw new Error(`Unknown far-from-home metric "${name}".`)
}

function filteredParaSeries(
  context: ComputedMetricContext,
  valueField: string,
  requirements: { state?: number; minimumThrottle?: number }
): TimeSample[] {
  const values = read(context, "PARA", null, valueField)
  const states = requirements.state === undefined ? [] : read(context, "PARA", null, "state")
  const throttles = requirements.minimumThrottle === undefined
    ? []
    : read(context, "PARA", null, "thr")
  const stateByTime = new Map(states.map((sample) => [sample.time, sample.value]))
  const throttleByTime = new Map(throttles.map((sample) => [sample.time, sample.value]))
  return inWindow(values, context.section).filter((sample) =>
    (requirements.state === undefined || stateByTime.get(sample.time) === requirements.state) &&
    (requirements.minimumThrottle === undefined ||
      (throttleByTime.get(sample.time) ?? Number.NEGATIVE_INFINITY) > requirements.minimumThrottle)
  )
}

const parachute: ComputedMetricFunction = (context) => {
  const name = context.metric.amKey ?? ""
  if (name === "para_altdelta_max") {
    const stateTimes = new Set(
      read(context, "PARA", null, "state")
        .filter((sample) =>
          context.section.start !== null &&
          context.section.end !== null &&
          sample.time >= context.section.start &&
          sample.time <= context.section.end &&
          sample.value === 1
        )
        .map((sample) => sample.time)
    )
    return deltaValues(
      read(context, "PARA", null, "alt").filter((sample) => stateTimes.has(sample.time)),
      read(context, "PARA", null, "t_alt").filter((sample) => stateTimes.has(sample.time)),
      context.section,
      "max_abs"
    )
  }

  const definitions: Record<string, {
    field: string
    kind: "min" | "max"
    requirements?: { state?: number; minimumThrottle?: number }
  }> = {
    para_vtolsink_max: { field: "sk", kind: "max" },
    para_cvtol_max: { field: "c_vtol", kind: "max" },
    para_calt_max: { field: "c_alt", kind: "max", requirements: { state: 1 } },
    para_xt_max: { field: "xt", kind: "max", requirements: { state: 1 } },
    para_cxt_max: { field: "c_xt", kind: "max", requirements: { state: 1 } },
    para_motcur_min: {
      field: "cur",
      kind: "min",
      requirements: { state: 1, minimumThrottle: 90 }
    },
    para_cmot_max: {
      field: "c_mot",
      kind: "max",
      requirements: { state: 1, minimumThrottle: 90 }
    }
  }
  const definition = definitions[name]
  if (!definition) throw new Error(`Unknown parachute metric "${name}".`)
  return statistic(
    filteredParaSeries(context, definition.field, definition.requirements ?? {}),
    definition.kind,
    context.section
  )
}

const parameterWarnings: ComputedMetricFunction = (context) => {
  const count = context.parameterResults.filter((item) =>
    item.status === "MISMATCH" || item.status === "MISSING"
  ).length
  return measured(count, 1)
}

const laneSwitch: ComputedMetricFunction = (context) => {
  const times = context.markers.lane_switch?.times ?? []
  const count = context.section.start !== null && context.section.end !== null
    ? times.filter((time) => time >= context.section.start! && time <= context.section.end!).length
    : times.length
  return measured(count, 1)
}

export const legacyComputedMetrics: ComputedMetricRegistry = {
  palier,
  track_delta: trackDelta,
  transition_time: transitionTime,
  transition_alt: transitionAltitude,
  arsp_delta: arspDelta,
  rcou_ctrl1_extreme: motorControlExtreme,
  consperkm: consumptionPerKilometer,
  ffh: farFromHome,
  para: parachute,
  pm_warnings: parameterWarnings,
  lane_switch: laneSwitch
}
