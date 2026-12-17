const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("fastlogDesktop", {
    isElectron: true,
    selectBatchFolder: () => ipcRenderer.invoke("fastlog:select-batch-folder"),
    readBatchBinary: (folderRoot, relativePath) =>
        ipcRenderer.invoke("fastlog:read-batch-binary", folderRoot, relativePath),
    readBatchText: (folderRoot, relativePath) =>
        ipcRenderer.invoke("fastlog:read-batch-text", folderRoot, relativePath),
    writeBatchAm: (folderRoot, relativeAmPath, content) =>
        ipcRenderer.invoke("fastlog:write-batch-am", folderRoot, relativeAmPath, content),
    loadWorkspace: () => ipcRenderer.invoke("fastlog:load-workspace"),
    saveWorkspace: (payload) => ipcRenderer.invoke("fastlog:save-workspace", payload)
})
