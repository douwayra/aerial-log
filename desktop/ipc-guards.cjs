const fs = require("node:fs/promises")
const path = require("node:path")

function assertTrustedSender(senderUrl, localUrl) {
    if (!localUrl) throw new Error("Service local non initialisé.")
    const expectedOrigin = new URL(localUrl).origin
    if (!senderUrl || new URL(senderUrl).origin !== expectedOrigin) {
        throw new Error("Origine IPC non autorisée.")
    }
}

function resolveBatchFile(folderRoot, relativePath, approvedBatchRoots) {
    if (typeof folderRoot !== "string" || !approvedBatchRoots.has(folderRoot)) {
        throw new Error("Dossier de lot non autorisé.")
    }
    if (typeof relativePath !== "string" || !relativePath.trim()) {
        throw new Error("Chemin de fichier invalide.")
    }
    const resolved = path.resolve(folderRoot, relativePath)
    const rel = path.relative(folderRoot, resolved)
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error("Accès hors du dossier sélectionné refusé.")
    }
    return resolved
}

function assertAmPath(relativeAmPath) {
    if (typeof relativeAmPath !== "string" || !relativeAmPath.toLowerCase().endsWith(".am")) {
        throw new Error("Seule l'écriture de fichiers .am est autorisée.")
    }
}

async function scanBatchDirectory(rootDir) {
    const allRelative = new Set()
    const statsByRel = new Map()

    async function walk(currentDir) {
        const entries = await fs.readdir(currentDir, { withFileTypes: true })
        for (const entry of entries) {
            const fullPath = path.join(currentDir, entry.name)
            if (entry.isDirectory()) {
                await walk(fullPath)
            } else if (entry.isFile()) {
                const rel = path.relative(rootDir, fullPath).split(path.sep).join("/")
                allRelative.add(rel.toLowerCase())
                if (entry.name.toLowerCase().endsWith(".bin")) {
                    const stat = await fs.stat(fullPath)
                    statsByRel.set(rel, {
                        relativePath: rel,
                        fileName: entry.name,
                        lastModified: stat.mtimeMs
                    })
                }
            }
        }
    }

    await walk(rootDir)
    return [...statsByRel.values()].map((item) => {
        const stem = item.relativePath.replace(/\.bin$/i, "")
        return {
            ...item,
            hasPrf: allRelative.has(`${stem}.prf`.toLowerCase()),
            hasAm: allRelative.has(`${stem}.am`.toLowerCase())
        }
    })
}

module.exports = {
    assertAmPath,
    assertTrustedSender,
    resolveBatchFile,
    scanBatchDirectory
}
