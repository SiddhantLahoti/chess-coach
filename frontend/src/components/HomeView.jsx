import { useState } from "react";
import { syncPlayerGames, fetchPlayerStats, fetchPlayerGames } from "../services/api";

const SAMPLE_PLAYERS = [
    { platform: "chesscom", username: "hikaru", label: "Hikaru (Chess.com)" },
    { platform: "chesscom", username: "magnuscarlsen", label: "Magnus Carlsen" },
    { platform: "lichess", username: "DrNykterstein", label: "DrNykterstein (Lichess)" },
];

export default function HomeView({ onProfileLoaded }) {
    const [platform, setPlatform] = useState("chesscom");
    const [username, setUsername] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function runSync(targetPlatform, targetUser) {
        const cleanUser = targetUser.trim();
        if (!cleanUser) return;

        setLoading(true);
        setError("");
        setPlatform(targetPlatform);
        setUsername(cleanUser);

        try {
            const syncRes = await syncPlayerGames(targetPlatform, cleanUser, 25);
            const [statsRes, gamesRes] = await Promise.all([
                fetchPlayerStats(syncRes.username),
                fetchPlayerGames(syncRes.username),
            ]);
            onProfileLoaded({
                platform: targetPlatform,
                username: syncRes.username,
                stats: statsRes,
                games: gamesRes,
                syncMessage: `Synced ${syncRes.added} new games (${syncRes.total_in_db} total saved).`,
            });
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }

    function handleSubmit(e) {
        e.preventDefault();
        runSync(platform, username);
    }

    return (
        <div className="max-w-2xl mx-auto py-16 sm:py-24 text-center space-y-8">
            <div className="space-y-3">
                <div className="inline-block text-xs font-semibold uppercase tracking-wider text-rose-700 bg-rose-50 border border-rose-200 px-3.5 py-1 rounded-full">
                    Engine Truth &middot; Human Reality
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                    Understand your chess mistakes{" "}
                    <span className="text-blue-600">more clearly.</span>
                </h1>
                <p className="text-sm sm:text-base text-slate-600 max-w-lg mx-auto leading-relaxed">
                    Sync your recent Chess.com or Lichess games, compare Stockfish lines against practical human moves at your rating, and get grounded coaching on every critical turn.
                </p>
            </div>

            <form
                onSubmit={handleSubmit}
                className="flex flex-col sm:flex-row gap-3 bg-white border border-slate-200 p-3 rounded-2xl shadow-sm shadow-blue-900/5"
            >
                <select
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value)}
                    className="bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                >
                    <option value="chesscom">Chess.com</option>
                    <option value="lichess">Lichess</option>
                </select>
                <input
                    type="text"
                    placeholder="Enter username (e.g. SiddhantLahoti)"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="flex-1 bg-slate-50 border border-slate-200 text-slate-900 placeholder-slate-400 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                />
                <button
                    type="submit"
                    disabled={loading}
                    className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 text-white font-semibold text-sm px-6 py-2.5 rounded-xl transition cursor-pointer whitespace-nowrap shadow-xs"
                >
                    {loading ? "Syncing..." : "Analyze Player"}
                </button>
            </form>

            {error && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm px-4 py-3 rounded-xl text-left">
                    {error}
                </div>
            )}

            <div className="space-y-2.5">
                <p className="text-xs text-slate-500 uppercase tracking-wider font-medium">Quick try</p>
                <div className="flex flex-wrap justify-center gap-2">
                    {SAMPLE_PLAYERS.map((p) => (
                        <button
                            key={`${p.platform}-${p.username}`}
                            type="button"
                            disabled={loading}
                            onClick={() => runSync(p.platform, p.username)}
                            className="text-xs font-medium text-slate-700 bg-white hover:bg-orange-50 border border-slate-200 hover:border-orange-200 hover:text-orange-800 px-3.5 py-1.5 rounded-full transition cursor-pointer disabled:opacity-50 shadow-xs"
                        >
                            {p.label}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}