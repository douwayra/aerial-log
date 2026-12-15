(() => {
    const embedded = new URLSearchParams(window.location.search).get("embedded") === "1"
    if (!embedded || window.parent === window) return

    document.documentElement.classList.add("aeral-pilot-embedded")
    window.addEventListener("message", (event) => {
        if (event.source !== window.parent || event.origin !== window.location.origin) return
        const message = event.data
        if (message?.type !== "AERAL_PILOT_LOAD_FILE" || !(message.bytes instanceof ArrayBuffer)) return

        const input = document.getElementById("fileItem")
        if (!input) return

        const file = new File([message.bytes], message.name, { type: message.mimeType || "application/octet-stream" })
        const transfer = new DataTransfer()
        transfer.items.add(file)
        input.files = transfer.files
        input.dispatchEvent(new Event("change", { bubbles: true }))
        window.parent.postMessage({ type: "AERAL_PILOT_FILE_ACCEPTED", name: message.name }, event.origin)
    })
})()
