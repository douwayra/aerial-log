export type MetricSeverity = "ALERT" | "WARN"
export type MetricStatus = MetricSeverity | "OK" | "NA" | "DISABLED" | "ERROR"
export type SectionStatus = "ACTIVE" | "MISSING_PHASE" | "DISABLED"
export type BoundaryMode = "strict" | "inclusive"
export type MarkerOccurrence = "first" | "last" | "all"
export type FlightMode = "transition" | "vertical-only"

export interface Criterion {
  section: string
  metric: string
  min: number | null
  max: number | null
  enabled: boolean
  severity: MetricSeverity
  note?: string
}

export interface MetricValue {
  section: string
  metric: string
  value: number | null
  nSamples: number
}

export interface MetricEvaluationContext {
  sectionStatus: SectionStatus
  roleAvailable: boolean
  boundary?: BoundaryMode
}

export interface MetricEvaluation {
  section: string
  metric: string
  value: number | null
  nSamples: number
  status: MetricStatus
  reason?: string
}

export interface MetricDefinition {
  id: string
  label: string
  amKey?: string
  unit?: string
  scale?: number
  decimals?: number
  sections: string[]
  description?: string
}

export type MetricCatalog = Record<string, MetricDefinition>

export type MetricStatistic =
  | { kind: "min" | "max" | "avg" | "absmax" | "first" | "last" | "range" }
  | { kind: "devmax"; reference: number }
  | { kind: "percentile"; percentile: number }
  | { kind: "window_avg"; edge: "start" | "end"; seconds: number }
  | { kind: "count"; operator: "<" | "<=" | ">" | ">=" | "==" | "!="; value: number }

export type MetricSource =
  | { role: string; field: string }
  | { message: string; instance: number | null; field: string }

interface MetricBase extends MetricDefinition {
  source?: MetricSource
  stat?: MetricStatistic
}

export interface SimpleMetricDefinition extends MetricBase {
  kind: "simple"
  source: MetricSource
  stat: MetricStatistic
}

export interface GroupMetricDefinition extends MetricBase {
  kind: "group"
  source: MetricSource
  stat: MetricStatistic
  groupAgg: "avg" | "max" | "min" | "spread"
}

export interface FormulaMetricDefinition extends MetricBase {
  kind: "formula"
  expr: string
}

export interface ComputedMetricDefinition extends MetricBase {
  kind: "computed"
  fn: string
}

export type ExecutableMetricDefinition =
  | SimpleMetricDefinition
  | GroupMetricDefinition
  | FormulaMetricDefinition
  | ComputedMetricDefinition

export interface RoleInstanceBinding {
  kind: "instance"
  message: string
  instance: number
}

export interface RoleChannelsBinding {
  kind: "channels"
  message: string
  instance: number | null
  channels: string[]
}

export interface RoleInstancesBinding {
  kind: "instances"
  message: string
  instances: number[]
}

export type RoleBinding = RoleInstanceBinding | RoleChannelsBinding | RoleInstancesBinding
export type ProfileRoles = Record<string, RoleBinding>

export interface TimeSample {
  time: number
  value: number
}

export interface MetricDataSource {
  readSeries(message: string, instance: number | null, field: string): readonly TimeSample[] | undefined
}

export interface MetricComputedValue {
  value: number | null
  nSamples: number
  roleAvailable: boolean
}

export interface LogMessage {
  time: number
  text: string
}

export interface MarkerDefinition {
  id: string
  text: string
  occurrence: MarkerOccurrence
  after?: string
  before?: string
}

export interface MarkerOverride {
  text?: string
  occurrence?: MarkerOccurrence
}

export interface DetectedMarker {
  id: string
  time: number | null
  times: number[]
  messageIndex: number | null
}

export interface MarkerBoundary {
  markers: string[]
  strategy: "first-available" | "max" | "min"
  offset_s?: number
}

export interface SectionDefinition {
  id: string
  label: string
  order: number
  type: "markers" | "algorithm" | "params"
  amPrefix: string
  start?: MarkerBoundary
  end?: MarkerBoundary
  algorithm?: string
  sourceSection?: string
  condition?: {
    markerExists: string
  }
  flightMode?: FlightMode
}

export interface SectionWindow {
  section: string
  start: number | null
  end: number | null
  status: SectionStatus
  missingMarkers: string[]
  reason?: string
}

export interface PhaseDetectionOptions {
  enabledSections: ReadonlySet<string>
  markerOverrides?: Record<string, MarkerOverride>
  computedMarkers?: Record<string, number>
}

export interface PhaseDetectionResult {
  flightMode: FlightMode
  markers: Record<string, DetectedMarker>
  sections: SectionWindow[]
  missingMarkers: string[]
}

export interface SectionsConfiguration {
  computedMarkers: string[]
  markers: MarkerDefinition[]
  sections: SectionDefinition[]
}

export interface MetricsConfiguration {
  metrics: ExecutableMetricDefinition[]
}

export interface ProfileChangelogEntry {
  version: number
  date: string
  author: string
  summary: string
}

export type ParameterReference =
  | { mode: "exact"; value: number }
  | { mode: "tolerance"; value: number; tol: number | { relativePercent: number } }
  | { mode: "list"; values: number[] }
  | { mode: "ignore" }

export interface DroneProfile {
  id: string
  name: string
  description: string
  frame: {
    vtolMotors: number
    layout: string
    qFrameClass: number
  }
  firmware: string
  version: number
  changelog: ProfileChangelogEntry[]
  roles: ProfileRoles
  sectionsEnabled: string[]
  markerOverrides: Record<string, MarkerOverride>
  criteria: Criterion[]
  referenceParams: Record<string, ParameterReference>
}

export interface ParameterExclusion {
  id: string
  patterns: string[]
  reason: string
}

export interface ParameterComparison {
  name: string
  expected: ParameterReference
  actual: number | null
  status: "MATCH" | "MISMATCH" | "MISSING" | "IGNORED"
  reason?: string
}
