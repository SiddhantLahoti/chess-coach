const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:8000/api";

async function request(path, options = {}) {
    const res = await fetch(`${API_BASE}${path}`, {
        headers: { "Content-Type": "application/json" },
        ...options,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.detail || `Request failed (${res.status})`);
    }
    return data;
}

export function syncPlayerGames(platform, username, limit = 25) {
    return request("/players/sync", {
        method: "POST",
        body: JSON.stringify({ platform, username, limit }),
    });
}

export function fetchPlayerStats(username) {
    return request(`/players/${encodeURIComponent(username)}/stats`);
}

export function fetchPlayerGames(username) {
    return request(`/players/${encodeURIComponent(username)}/games`);
}

export function fetchPlayerReport(username) {
    return request(`/players/${encodeURIComponent(username)}/report`);
}

export function generatePlayerReport(username, force = false) {
    return request(`/players/${encodeURIComponent(username)}/report?force=${force}`, {
        method: "POST",
    });
}

export function fetchGameDetails(gameId) {
    return request(`/games/${gameId}`);
}

export function analyzeGame(gameId, force = false) {
    return request(`/games/${gameId}/analyze?force=${force}`, {
        method: "POST",
    });
}

export function saveMaiaSummary(gameId, maiaSummary, maiaByPly = null) {
    return request(`/games/${gameId}/maia`, {
        method: "POST",
        body: JSON.stringify({
            maia_summary: maiaSummary,
            maia_by_ply: maiaByPly,
        }),
    });
}

export function getCoachNote(gameId, force = false) {
    return request(`/games/${gameId}/coach?force=${force}`, {
        method: "POST",
    });
}