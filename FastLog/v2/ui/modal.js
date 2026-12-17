export function openFormModal({
  title,
  subtitle = "",
  fields = [],
  submitLabel = "Valider",
  danger = false
}) {
  return new Promise((resolve) => {
    const backdrop = document.getElementById("app-modal")
    const titleEl = document.getElementById("modal-title")
    const subtitleEl = document.getElementById("modal-subtitle")
    const bodyEl = document.getElementById("modal-body")
    const errorEl = document.getElementById("modal-error")
    const form = document.getElementById("modal-form")
    const cancelBtn = document.getElementById("modal-cancel-btn")
    const closeBtn = document.getElementById("modal-close-btn")
    const submitBtn = document.getElementById("modal-submit-btn")

    titleEl.textContent = title
    subtitleEl.textContent = subtitle
    subtitleEl.hidden = !subtitle
    errorEl.hidden = true
    errorEl.textContent = ""
    submitBtn.textContent = submitLabel
    submitBtn.className = `btn btn-sm ${danger ? "btn-danger" : "btn-primary"}`

    bodyEl.replaceChildren()
    const inputs = new Map()
    for (const field of fields) {
      const wrap = document.createElement("label")
      wrap.className = "field-stack"
      wrap.textContent = field.label
      const input = document.createElement(field.options ? "select" : "input")
      input.className = "text-input"
      input.name = field.name
      if (field.options) {
        for (const opt of field.options) {
          const option = document.createElement("option")
          option.value = opt.value
          option.textContent = opt.label
          input.append(option)
        }
        input.value = field.value ?? field.options[0]?.value ?? ""
      } else {
        input.type = field.type ?? "text"
        input.value = field.value ?? ""
        if (field.placeholder) input.placeholder = field.placeholder
        if (field.required) input.required = true
      }
      inputs.set(field.name, { input, field })
      wrap.append(input)
      bodyEl.append(wrap)
    }

    const cleanup = (result) => {
      backdrop.hidden = true
      form.removeEventListener("submit", onSubmit)
      cancelBtn.removeEventListener("click", onCancel)
      closeBtn.removeEventListener("click", onCancel)
      backdrop.removeEventListener("click", onBackdropClick)
      window.removeEventListener("keydown", onKeyDown)
      resolve(result)
    }

    const onCancel = () => cleanup(null)
    const onBackdropClick = (event) => {
      if (event.target === backdrop) onCancel()
    }
    const onKeyDown = (event) => {
      if (event.key === "Escape") onCancel()
    }
    const onSubmit = (event) => {
      event.preventDefault()
      const values = {}
      for (const [name, { input, field }] of inputs.entries()) {
        const val = input.value.trim()
        if (field.required && !val) {
          errorEl.textContent = `Le champ "${field.label}" est obligatoire.`
          errorEl.hidden = false
          input.focus()
          return
        }
        if (field.validate) {
          const msg = field.validate(val)
          if (msg) {
            errorEl.textContent = msg
            errorEl.hidden = false
            input.focus()
            return
          }
        }
        values[name] = val
      }
      cleanup(values)
    }

    form.addEventListener("submit", onSubmit)
    cancelBtn.addEventListener("click", onCancel)
    closeBtn.addEventListener("click", onCancel)
    backdrop.addEventListener("click", onBackdropClick)
    window.addEventListener("keydown", onKeyDown)
    backdrop.hidden = false

    const firstInput = bodyEl.querySelector("input, select")
    if (firstInput) firstInput.focus()
    else submitBtn.focus()
  })
}

export async function openConfirmModal({
  title,
  message,
  confirmLabel = "Confirmer",
  danger = false
}) {
  const result = await openFormModal({
    title,
    subtitle: message,
    fields: [],
    submitLabel: confirmLabel,
    danger
  })
  return result !== null
}
