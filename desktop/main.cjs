const { app, BrowserWindow, dialog, ipcMain } = require("electron")
const { randomUUID } = require("node:crypto")
const { spawn } = require("node:child_process")
const fs = require("node:fs/promises")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const {
    assertAmPath,
    assertTrustedSender,
    resolveBatchFile,
    scanBatchDirectory
} = require("./ipc-guards.cjs")

const APP_ID = "aerial-log-desktop"
const DATA_DIR = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
    "Aerial Log"
)
const FASTLOG_WORKSPACE_FILE = path.join(DATA_DIR, "FastLog-v2", "workspace.json")
const PORT_FILE = path.join(DATA_DIR, "server-port.txt")
const INSTANCE_ID = randomUUID()
const approvedBatchRoots = new Set()

let backend
let backendExit
let backendOwnsServer = false
let localUrl
let window
let isQuitting = false

function requestJson(url) {
    return new Promise((resolve, reject) => {
        const request = http.get(url, (response) => {
            let body = ""
            response.setEncoding("utf8")
            response.on("data", (chunk) => { body += chunk })
            response.on("end", () => {
                if (response.statusCode < 200 || response.statusCode >= 300) {
                    reject(new Error(`Local service returned HTTP ${response.statusCode}`))
                    return
                }
                try {
                    resolve(JSON.parse(body))
                } catch (error) {
                    reject(error)
                }
            })
        })
        request.setTimeout(1500, () => request.destroy(new Error("Local service timed out")))
        request.on("error", reject)
    })
}

function postShutdown(url) {
    return new Promise((resolve) => {
        const request = http.request(url, { method: "POST" }, (response) => {
            response.resume()
            response.on("end", resolve)
        })
        request.setTimeout(1500, () => request.destroy())
        request.on("error", resolve)
        request.end()
    })
}

function backendPath() {
    return app.isPackaged
        ? path.join(process.resourcesPath, "AerialLogBackend.exe")
        : path.resolve(__dirname, "..", "dist", "AerialLog-backend", "AerialLogBackend.exe")
}

async function startBackend() {
    const executable = backendPath()
    backend = spawn(executable, [], {
        windowsHide: true,
        stdio: "ignore",
        env: {
            ...process.env,
            AERIAL_LOG_NO_BROWSER: "1",
            AERIAL_LOG_INSTANCE_ID: INSTANCE_ID
        }
    })
    backendExit = new Promise((resolve) => backend.once("exit", resolve))

    let spawnError
    backend.once("error", (error) => { spawnError = error })
    const deadline = Date.now() + 45000

    while (Date.now() < deadline) {
        if (spawnError) {
            throw new Error(`Impossible de démarrer le service local : ${spawnError.message}`)
        }

        try {
            const portText = (await fs.readFile(PORT_FILE, "utf8")).trim()
            const port = Number(portText)
            if (Number.isInteger(port) && port > 0 && port <= 65535) {
                const url = `http://127.0.0.1:${port}/`
                const health = await requestJson(`${url}api/health`)
                if (health.application === APP_ID) {
                    localUrl = url
                    backendOwnsServer = health.instanceId === INSTANCE_ID
                    return url
                }
            }
        } catch {
            if (backend.exitCode !== null) {
                throw new Error("Le service local s’est arrêté avant de devenir disponible.")
            }
        }

        await new Promise((resolve) => setTimeout(resolve, 350))
    }

    throw new Error("Le service local ne répond pas après 45 secondes.")
}

function createWindow(url) {
    window = new BrowserWindow({
        width: 1460,
        height: 940,
        minWidth: 980,
        minHeight: 640,
        title: "Aerial Log — Flight Systems",
        icon: path.resolve(__dirname, "..", "images", "aeriallog-logo.png"),
        autoHideMenuBar: true,
        backgroundColor: "#0b151c",
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            preload: path.join(__dirname, "preload.cjs")
        }
    })
    window.removeMenu()

    const localOrigin = new URL(url).origin
    window.webContents.on("will-navigate", (event, targetUrl) => {
        try {
            if (new URL(targetUrl).origin !== localOrigin) {
                event.preventDefault()
            }
        } catch {
            event.preventDefault()
        }
    })
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
        callback(false)
    })
    window.loadURL(url)
}

function registerFastlogIpc() {
    const checkSender = (event) => assertTrustedSender(event.senderFrame?.url ?? "", localUrl)

    ipcMain.handle("fastlog:select-batch-folder", async (event) => {
        checkSender(event)
        const selection = await dialog.showOpenDialog(window, {
            title: "Choisir le dossier de logs (.bin + .prf)",
            properties: ["openDirectory"]
        })
        if (selection.canceled || !selection.filePaths.length) return null
        const folderRoot = path.resolve(selection.filePaths[0])
        approvedBatchRoots.add(folderRoot)
        const items = await scanBatchDirectory(folderRoot)
        return { folderRoot, items }
    })

    ipcMain.handle("fastlog:read-batch-binary", async (event, folderRoot, relativePath) => {
        checkSender(event)
        const fullPath = resolveBatchFile(folderRoot, relativePath, approvedBatchRoots)
        const buf = await fs.readFile(fullPath)
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    })

    ipcMain.handle("fastlog:read-batch-text", async (event, folderRoot, relativePath) => {
        checkSender(event)
        const fullPath = resolveBatchFile(folderRoot, relativePath, approvedBatchRoots)
        return fs.readFile(fullPath, "utf8")
    })

    ipcMain.handle("fastlog:write-batch-am", async (event, folderRoot, relativeAmPath, content) => {
        checkSender(event)
        assertAmPath(relativeAmPath)
        const fullPath = resolveBatchFile(folderRoot, relativeAmPath, approvedBatchRoots)
        await fs.writeFile(fullPath, String(content), "utf8")
        return true
    })

    ipcMain.handle("fastlog:load-workspace", async (event) => {
        checkSender(event)
        try {
            const raw = await fs.readFile(FASTLOG_WORKSPACE_FILE, "utf8")
            return JSON.parse(raw)
        } catch {
            return null
        }
    })

    ipcMain.handle("fastlog:save-workspace", async (event, payload) => {
        checkSender(event)
        await fs.mkdir(path.dirname(FASTLOG_WORKSPACE_FILE), { recursive: true })
        await fs.writeFile(FASTLOG_WORKSPACE_FILE, JSON.stringify(payload, null, 2), "utf8")
        return true
    })
}

async function stopBackend() {
    if (backendOwnsServer && localUrl) {
        await postShutdown(new URL("/api/shutdown", localUrl))
    }

    if (backend && backend.exitCode === null) {
        await Promise.race([
            backendExit,
            new Promise((resolve) => setTimeout(resolve, 3000))
        ])
        if (backend.exitCode === null) {
            backend.kill()
        }
    }
}

if (!app.requestSingleInstanceLock()) {
    app.quit()
} else {
    app.on("second-instance", () => {
        if (window) {
            if (window.isMinimized()) window.restore()
            window.focus()
        }
    })

    app.whenReady().then(async () => {
        try {
            registerFastlogIpc()
            createWindow(await startBackend())
        } catch (error) {
            dialog.showErrorBox(
                "Aerial Log n’a pas pu démarrer",
                `${error.message}\n\nConsultez le journal local dans %LOCALAPPDATA%\\Aerial Log\\logs.`
            )
            app.quit()
        }
    })

    app.on("before-quit", (event) => {
        if (isQuitting) return
        event.preventDefault()
        isQuitting = true
        stopBackend().finally(() => app.quit())
    })
}
