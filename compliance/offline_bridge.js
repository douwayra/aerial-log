(function (root) {
    'use strict'

    let cachedReleases = null

    /**
     * Match a firmware short or full git hash against the local official release tag list.
     * @param {Array<{name: string, sha: string}>} tags
     * @param {string} hash
     * @returns {{matched: boolean, tags: string[], hash: string}}
     */
    function matchReleaseHash(tags, hash) {
        const normalized = typeof hash === 'string' ? hash.trim().toLowerCase() : ''
        if (!normalized || !Array.isArray(tags)) {
            return { matched: false, tags: [], hash: normalized }
        }
        const matchedTags = []
        for (const tag of tags) {
            if (tag && typeof tag.sha === 'string' && tag.sha.toLowerCase().startsWith(normalized)) {
                matchedTags.push(tag.name)
            }
        }
        return {
            matched: matchedTags.length > 0,
            tags: matchedTags,
            hash: normalized
        }
    }

    async function loadLocalReleases() {
        if (cachedReleases !== null) {
            return cachedReleases
        }
        const sources = ['/api/releases', '../compliance/releases.json']
        for (const url of sources) {
            try {
                const resp = await fetch(url, { cache: 'no-store' })
                if (resp.ok) {
                    const data = await resp.json()
                    if (data && Array.isArray(data.tags)) {
                        cachedReleases = data.tags
                        return cachedReleases
                    }
                }
            } catch {
                // Try next local source
            }
        }
        return null
    }

    async function checkReleaseOffline(hash, paragraph) {
        if (!paragraph) {
            return
        }
        paragraph.appendChild(document.createElement('br'))
        const tags = await loadLocalReleases()
        if (!tags) {
            paragraph.appendChild(document.createTextNode('Version check failed: local releases list unavailable (' + hash + ')'))
            return
        }
        const result = matchReleaseHash(tags, hash)
        if (result.matched) {
            paragraph.appendChild(document.createTextNode('Official release (offline):'))
            paragraph.appendChild(document.createElement('br'))
            paragraph.appendChild(document.createTextNode(result.tags.join(', ')))
            return
        }
        paragraph.appendChild(document.createTextNode('Warning: firmware hash not in local official releases (' + hash + ')'))
    }

    async function initLocalToolbar() {
        if (typeof document === 'undefined') {
            return
        }
        const statusEl = document.getElementById('local-status-text')
        const quitBtn = document.getElementById('local-quit-btn')
        if (!statusEl && !quitBtn) {
            return
        }
        try {
            const resp = await fetch('/api/health', { cache: 'no-store' })
            if (resp.ok) {
                const info = await resp.json()
                if (statusEl) {
                    statusEl.textContent = 'Mode hors ligne local (' + info.addr + ') — Dossier données : ' + info.dataDir
                }
                if (quitBtn) {
                    quitBtn.hidden = false
                }
            } else if (statusEl) {
                statusEl.textContent = 'Mode statique local (sans lanceur)'
            }
        } catch {
            if (statusEl) {
                statusEl.textContent = 'Mode statique local (sans lanceur)'
            }
        }
    }

    async function shutdown() {
        const statusEl = document.getElementById('local-status-text')
        const quitBtn = document.getElementById('local-quit-btn')
        if (quitBtn) {
            quitBtn.disabled = true
        }
        try {
            await fetch('/api/shutdown', { method: 'POST' })
            if (statusEl) {
                statusEl.textContent = 'Serveur local arrêté proprement. Vous pouvez fermer cet onglet.'
            }
        } catch {
            if (statusEl) {
                statusEl.textContent = 'Serveur local arrêté. Vous pouvez fermer cet onglet.'
            }
        }
    }

    const api = {
        matchReleaseHash,
        loadLocalReleases,
        checkReleaseOffline,
        initLocalToolbar,
        shutdown
    }

    if (typeof window !== 'undefined') {
        window.LocalCompliance = api
        window.addEventListener('DOMContentLoaded', initLocalToolbar)
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api
    }
})(typeof globalThis !== 'undefined' ? globalThis : this)
