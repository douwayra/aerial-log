export { evaluateMetric } from "./evaluator.js"
export { detectPhases } from "./phases/phase-detector.js"
export { runMetricEngine, calculateStatistic } from "./metrics/metric-engine.js"
export { evaluateFormula } from "./metrics/formula.js"
export { resolveMetricSources } from "./roles/role-resolver.js"
export { deriveRolesFromParameters, suggestProfileForLog } from "./roles/role-derivation.js"
export { getFormulaDependencies } from "./metrics/formula.js"
export { parseParameterFile, parseBinaryParameters, toParameterReferences } from "./params/parameter-import.js"
export { compareParameters } from "./params/parameter-comparator.js"
export { serializeAm, serializeResultsCsv, serializeResultsJson } from "./export/results.js"
export { DataflashWorkerClient } from "./worker/dataflash-worker-client.js"
export type {
  DataflashAnalysisInput,
  DataflashAnalysisResult,
  MetricSeriesRequestInput,
  MetricSeriesResult
} from "./worker/dataflash-analysis.js"
export type { ParsedDataflashLog } from "./worker/dataflash-worker-runtime.js"
export { ConfigValidationError, validateCriteria } from "./config/validate-criteria.js"
export { validateProfile } from "./config/validate-profile.js"
export { validateMetricsConfiguration } from "./config/validate-metrics.js"
export { validateSectionsConfiguration } from "./config/validate-sections.js"
export { ConfigStore, formatCriterionThreshold, toMetricCatalog } from "./config/config-store.js"
export { processBatchEntries } from "./batch/batch-processor.js"
export {
  buildFlightAuthorizationReport,
  parseAmForAuthorization,
  renderFlightAuthorizationHtml
} from "./batch/flight-authorization.js"
export {
  compareFlights,
  serializeFlightComparisonCsv,
  serializeFlightComparisonJson
} from "./compare/flight-comparator.js"
export type {
  CompareFlightsOptions,
  ComparisonFlightInput,
  FlightComparisonResult,
  FlightComparisonSummary,
  MetricDiffRow,
  MetricTrend,
  ParameterDiffRow,
  ParameterDiffStatus,
  SectionComparisonSummary
} from "./compare/flight-comparator.js"
export type * from "./types.js"
