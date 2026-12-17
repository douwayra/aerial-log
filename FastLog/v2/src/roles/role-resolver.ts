import type { MetricSource, ProfileRoles, RoleBinding } from "../types.js"

export interface ResolvedMetricSource {
  message: string
  instance: number | null
  field: string
}

function isValidBinding(binding: RoleBinding): boolean {
  if (binding.kind === "instance") {
    return binding.message.length > 0 && Number.isInteger(binding.instance) && binding.instance >= 0
  }
  if (binding.kind === "channels") {
    return binding.message.length > 0 &&
      binding.channels.length > 0 &&
      binding.channels.every((channel) => channel.length > 0) &&
      (binding.instance === null || (Number.isInteger(binding.instance) && binding.instance >= 0))
  }
  return binding.message.length > 0 &&
    binding.instances.length > 0 &&
    binding.instances.every((instance) => Number.isInteger(instance) && instance >= 0)
}

export function resolveMetricSources(
  source: MetricSource,
  roles: ProfileRoles
): ResolvedMetricSource[] | null {
  if ("message" in source) {
    return [{
      message: source.message,
      instance: source.instance,
      field: source.field
    }]
  }

  if (!Object.hasOwn(roles, source.role)) return null
  const binding = roles[source.role]
  if (!binding || !isValidBinding(binding)) return null

  if (binding.kind === "instance") {
    return [{
      message: binding.message,
      instance: binding.instance,
      field: source.field
    }]
  }
  if (binding.kind === "channels") {
    return binding.channels.map((field) => ({
      message: binding.message,
      instance: binding.instance,
      field
    }))
  }
  return binding.instances.map((instance) => ({
    message: binding.message,
    instance,
    field: source.field
  }))
}
