import { useEffect, useState } from "react";
import {
    syncPlayerGames,
    fetchPlayerStats,
    fetchPlayerGames,
    fetchPlayerReport,
    generatePlayerReport,
} from "../services/api";

export default function ProfileView({
    platform,
    username,
    stats,
    games,
    syncMessage,
    onProfileLoaded,
    onSelectGame,
    onSwitchPlayer,
}) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const [reportState, setReportState] = useState(null);
    const [loadingReport, setLoadingReport] = useState(false);
    const [reportError, setReportError] = useState("");

    const analyzedCount = games.filter((g) => g.is_analyzed).length;

    useEffect(() => {
        let active = true;
        setReportError("");

        fetchPlayerReport(stats.username)
            .then(async (data) => {
                if (!active) return;
                setReportState(data);

                const needsGenerate = !data.exists && analyzedCount > 0;
                const needsUpdate =
                    data.exists &&
                    data.analyzed_games_count > (data.report_games_count || 0);

                if (needsGenerate || needsUpdate) {
                    setLoadingReport(true);
                    try {
                        const res = await generatePlayerReport(stats.username, needsUpdate);
                        if (!active) return;
                        setReportState({
                            exists: true,
                            cached: res.cached,
                            analyzed_games_count: res.analyzed_games_count,
                            report_games_count: res.analyzed_games_count,
                            aggregated_stats: res.aggregated_stats,
                            report: res.report,
                        });
                    } catch (err) {
                        if (active) setReportError(err.message);
                    } finally {
                        if (active) setLoadingReport(false);
                    }
                }
            })
            .catch(() => {
                // Non-blocking on initial load
            });

        return () => {
            active = false;
        };
    }, [stats.username, analyzedCount]);

    async function handleRefresh() {
        setLoading(true);
        setError("");
        try {
            const syncRes = await syncPlayerGames(platform, username, 25);
            const [statsRes, gamesRes] = await Promise.all([
                fetchPlayerStats(syncRes.username),
                fetchPlayerGames(syncRes.username),
            ]);
            onProfileLoaded({
                platform,
                username: syncRes.username,
                stats: statsRes,
                games: gamesRes,
                syncMessage: `Refreshed: ${syncRes.added} new games (${syncRes.total_in_db} total saved).`,
            });
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }

    async function handleGenerateReport(force = false) {
        setLoadingReport(true);
        setReportError("");
        try {
            const res = await generatePlayerReport(stats.username, force);
            setReportState({
                exists: true,
                cached: res.cached,
                analyzed_games_count: res.analyzed_games_count,
                report_games_count: res.analyzed_games_count,
                aggregated_stats: res.aggregated_stats,
                report: res.report,
            });
        } catch (err) {
            setReportError(err.message);
        } finally {
            setLoadingReport(false);
        }
    }

    const reportNeedsUpdate =
        reportState?.exists &&
        reportState.analyzed_games_count > (reportState.report_games_count || 0);

    const rating = stats.rating_summary || {};
    const recentForm = stats.recent_form || { results: [], streak_type: null, streak_count: 0 };

    return (
        <div className="space-y-6">
            {/* Player Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
                <div>
                    <div className="flex items-center gap-2.5">
                        <h1 className="text-xl font-bold text-slate-900">{stats.username}</h1>
                        <span className="text-[11px] font-medium uppercase tracking-wide px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                            {platform === "chesscom" ? "Chess.com" : "Lichess"}
                        </span>
                        {rating.current && (
                            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200">
                                {rating.current} Elo
                            </span>
                        )}
                    </div>
                    {syncMessage && <p className="text-xs text-blue-600 mt-1">{syncMessage}</p>}
                </div>

                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={handleRefresh}
                        disabled={loading}
                        className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold px-3.5 py-2 rounded-xl transition cursor-pointer"
                    >
                        {loading ? "Syncing..." : "Sync New Games"}
                    </button>
                    <button
                        type="button"
                        onClick={onSwitchPlayer}
                        className="bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium px-3.5 py-2 rounded-xl border border-slate-200 transition cursor-pointer"
                    >
                        Switch Player
                    </button>
                </div>
            </div>

            {error && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm px-4 py-3 rounded-xl">
                    {error}
                </div>
            )}

            {/* Overall KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <StatCard label="Games" value={stats.overall.games} />
                <StatCard label="Wins" value={stats.overall.wins} accent="text-blue-600" />
                <StatCard label="Losses" value={stats.overall.losses} accent="text-rose-500" />
                <StatCard label="Draws" value={stats.overall.draws} accent="text-slate-600" />
                <StatCard label="Win Rate" value={`${stats.overall.win_rate}%`} accent="text-orange-600" />
            </div>

            {/* New SQL Stats Row: Recent Form, Rating Snapshot, Best/Worst Openings */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2.5">
                    <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            Recent Form (Last 10)
                        </h3>
                        {recentForm.streak_count > 1 && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 capitalize">
                                {recentForm.streak_count} {recentForm.streak_type} streak
                            </span>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {recentForm.results.map((res, idx) => (
                            <span
                                key={idx}
                                className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center border ${res === "win"
                                    ? "bg-blue-50 text-blue-700 border-blue-200"
                                    : res === "loss"
                                        ? "bg-rose-50 text-rose-600 border-rose-200"
                                        : "bg-slate-100 text-slate-600 border-slate-200"
                                    }`}
                            >
                                {res === "win" ? "W" : res === "loss" ? "L" : "D"}
                            </span>
                        ))}
                    </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Rating Snapshot
                    </h3>
                    <div className="grid grid-cols-3 gap-2">
                        <MiniStat label="Current" value={rating.current ?? "—"} accent="text-blue-600" />
                        <MiniStat label="Peak" value={rating.peak ?? "—"} accent="text-orange-600" />
                        <MiniStat label="Low" value={rating.low ?? "—"} accent="text-slate-600" />
                    </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Opening Highlights
                    </h3>
                    <div className="space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2 bg-blue-50/70 border border-blue-100 rounded-lg px-2.5 py-1.5">
                            <span className="text-slate-700 truncate">
                                <strong className="text-blue-700 mr-1">Best:</strong>
                                {stats.best_opening ? stats.best_opening.opening_name : "Play 2+ games"}
                            </span>
                            {stats.best_opening && (
                                <span className="font-semibold text-blue-700 shrink-0">
                                    {stats.best_opening.win_rate}%
                                </span>
                            )}
                        </div>
                        <div className="flex items-center justify-between gap-2 bg-rose-50/70 border border-rose-100 rounded-lg px-2.5 py-1.5">
                            <span className="text-slate-700 truncate">
                                <strong className="text-rose-600 mr-1">Tough:</strong>
                                {stats.worst_opening ? stats.worst_opening.opening_name : "Play 2+ games"}
                            </span>
                            {stats.worst_opening && (
                                <span className="font-semibold text-rose-600 shrink-0">
                                    {stats.worst_opening.win_rate}%
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Player DNA Scouting Report */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-bold text-slate-900">Player DNA Scouting Report</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                            Built from {analyzedCount} analyzed {analyzedCount === 1 ? "game" : "games"}.
                            {reportNeedsUpdate && (
                                <span className="text-orange-600 font-medium ml-1">
                                    New games analyzed since your last report.
                                </span>
                            )}
                        </p>
                    </div>

                    <div className="flex items-center gap-2">
                        {reportState?.exists && (
                            <button
                                type="button"
                                onClick={() => handleGenerateReport(true)}
                                disabled={loadingReport || analyzedCount === 0}
                                className="bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-medium px-3 py-2 rounded-xl border border-slate-200 transition cursor-pointer"
                            >
                                {loadingReport ? "Updating..." : reportNeedsUpdate ? "Update Report" : "Regenerate"}
                            </button>
                        )}
                        {!reportState?.exists && (
                            <button
                                type="button"
                                onClick={() => handleGenerateReport(false)}
                                disabled={loadingReport || analyzedCount === 0}
                                className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-semibold px-4 py-2 rounded-xl transition cursor-pointer"
                            >
                                {loadingReport ? "Generating..." : "Generate Player Report"}
                            </button>
                        )}
                    </div>
                </div>

                {reportError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs px-3 py-2 rounded-lg">
                        {reportError}
                    </div>
                )}

                {loadingReport && !reportState?.exists && (
                    <p className="text-sm text-blue-700 bg-blue-50 border border-blue-100 rounded-xl p-4">
                        Generating your scouting report from {analyzedCount} analyzed {analyzedCount === 1 ? "game" : "games"}...
                    </p>
                )}
                {!reportState?.exists && !loadingReport && (
                    <p className="text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-4">
                        Analyze at least 1 game below to unlock your playing style, strengths, weaknesses, and 1-week focus plan.
                    </p>
                )}

                {reportState?.exists && reportState.report && (
                    <div className="space-y-4">
                        {reportState.aggregated_stats && (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                <MiniStat
                                    label="Avg Accuracy"
                                    value={`${reportState.aggregated_stats.avg_accuracy}%`}
                                    accent="text-blue-600"
                                />
                                <MiniStat
                                    label="Weakest Phase"
                                    value={reportState.aggregated_stats.weakest_phase || "—"}
                                    accent="text-orange-600 capitalize"
                                />
                                <MiniStat
                                    label="Analyzed Games"
                                    value={reportState.aggregated_stats.analyzed_games}
                                />
                                <MiniStat
                                    label="Human Alignment"
                                    value={
                                        reportState.aggregated_stats.avg_human_alignment != null
                                            ? `${reportState.aggregated_stats.avg_human_alignment}%`
                                            : "Pending"
                                    }
                                    accent="text-rose-600"
                                />
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div className="bg-blue-50/50 border border-blue-100 rounded-xl p-4">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 mb-1.5">
                                    Playing Style
                                </div>
                                <p className="text-sm text-slate-700 leading-relaxed">
                                    {reportState.report.playing_style}
                                </p>
                            </div>
                            <div className="bg-orange-50/60 border border-orange-100 rounded-xl p-4">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-orange-700 mb-1.5">
                                    Biggest Strength
                                </div>
                                <p className="text-sm text-slate-700 leading-relaxed">
                                    {reportState.report.biggest_strength}
                                </p>
                            </div>
                            <div className="bg-rose-50/60 border border-rose-100 rounded-xl p-4">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-700 mb-1.5">
                                    #1 Habit to Fix
                                </div>
                                <p className="text-sm text-slate-700 leading-relaxed">
                                    {reportState.report.top_weakness}
                                </p>
                            </div>
                        </div>

                        {reportState.report.focus_plan?.length > 0 && (
                            <div className="bg-linear-to-r from-blue-50/70 to-rose-50/70 border border-blue-100 rounded-xl p-4">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 mb-2">
                                    1-Week Focus Plan
                                </div>
                                <ul className="space-y-1.5 text-sm text-slate-700 list-disc list-inside">
                                    {reportState.report.focus_plan.map((step, i) => (
                                        <li key={i}>{step}</li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* White vs Black, Time Controls & Top Openings */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="space-y-6">
                    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
                        <h3 className="text-sm font-bold text-slate-900 mb-4">White vs. Black</h3>
                        <div className="space-y-4">
                            {stats.by_color.map((row) => (
                                <div key={row.color} className="space-y-1.5">
                                    <div className="flex justify-between text-sm">
                                        <span className="capitalize font-medium text-slate-800 flex items-center gap-2">
                                            <span
                                                className={`inline-block w-3 h-3 rounded-sm border ${row.color === "white"
                                                    ? "bg-white border-slate-400"
                                                    : "bg-slate-800 border-slate-700"
                                                    }`}
                                            />
                                            {row.color} ({row.games})
                                        </span>
                                        <span className="text-slate-500">
                                            <span className="text-blue-600 font-medium">{row.wins}W</span>{" "}
                                            <span className="text-rose-500 font-medium">{row.losses}L</span>{" "}
                                            <span>{row.draws}D</span> &middot;{" "}
                                            <strong className="text-slate-900">{row.win_rate}%</strong>
                                        </span>
                                    </div>
                                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                        <div
                                            className="h-full bg-blue-500 rounded-full"
                                            style={{ width: `${row.win_rate}%` }}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {stats.by_time_control?.length > 0 && (
                        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
                            <h3 className="text-sm font-bold text-slate-900 mb-4">By Time Control</h3>
                            <div className="space-y-3">
                                {stats.by_time_control.map((tc) => (
                                    <div key={tc.time_control} className="flex items-center justify-between text-sm">
                                        <span className="capitalize font-medium text-slate-700">
                                            {tc.time_control} <span className="text-slate-400 text-xs">({tc.games})</span>
                                        </span>
                                        <span className="text-xs text-slate-500">
                                            <span className="text-blue-600 font-semibold">{tc.wins}W</span> /{" "}
                                            <span className="text-rose-500 font-semibold">{tc.losses}L</span> / {tc.draws}D
                                            <span className="ml-2 font-bold text-slate-900">{tc.win_rate}%</span>
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                    <div className="px-5 py-4 border-b border-slate-200">
                        <h3 className="text-sm font-bold text-slate-900">Top Openings</h3>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                            <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                                <tr>
                                    <th className="px-5 py-3">Opening</th>
                                    <th className="px-3 py-3 text-center">Games</th>
                                    <th className="px-3 py-3 text-center">W / L / D</th>
                                    <th className="px-5 py-3 text-right">Win Rate</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {stats.openings.map((op) => (
                                    <tr key={op.opening_name} className="hover:bg-blue-50/40 transition">
                                        <td className="px-5 py-3 text-slate-800">{op.opening_name}</td>
                                        <td className="px-3 py-3 text-center text-slate-500">{op.games}</td>
                                        <td className="px-3 py-3 text-center text-slate-500 whitespace-nowrap">
                                            <span className="text-blue-600 font-medium">{op.wins}</span> /{" "}
                                            <span className="text-rose-500 font-medium">{op.losses}</span> / {op.draws}
                                        </td>
                                        <td className="px-5 py-3 text-right font-semibold text-slate-900">
                                            {op.win_rate}%
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {/* Recent Games */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-5 py-4 border-b border-slate-200 flex justify-between items-center">
                    <h3 className="text-sm font-bold text-slate-900">Recent Games</h3>
                    <span className="text-xs text-slate-500">Click any game to open the analysis workspace</span>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                            <tr>
                                <th className="px-5 py-3">Opening</th>
                                <th className="px-3 py-3">Color</th>
                                <th className="px-3 py-3">Result</th>
                                <th className="px-3 py-3">Speed</th>
                                <th className="px-3 py-3">Status</th>
                                <th className="px-5 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {games.map((g) => (
                                <tr key={g.id} className="hover:bg-blue-50/40 transition">
                                    <td className="px-5 py-3 text-slate-800">{g.opening_name}</td>
                                    <td className="px-3 py-3 capitalize text-slate-500">{g.player_color}</td>
                                    <td className="px-3 py-3">
                                        <ResultBadge result={g.result} />
                                    </td>
                                    <td className="px-3 py-3 capitalize text-slate-500">{g.time_control}</td>
                                    <td className="px-3 py-3">
                                        {g.is_analyzed ? (
                                            <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                                Analyzed
                                            </span>
                                        ) : (
                                            <span className="text-[11px] text-slate-400">Not scanned</span>
                                        )}
                                    </td>
                                    <td className="px-5 py-3 text-right">
                                        <button
                                            type="button"
                                            onClick={() => onSelectGame(g)}
                                            className="bg-white hover:bg-blue-600 hover:text-white text-blue-700 text-xs font-semibold px-3 py-1.5 rounded-lg border border-blue-200 hover:border-blue-600 transition cursor-pointer"
                                        >
                                            {g.is_analyzed ? "Open Review" : "Analyze Game"}
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}

function StatCard({ label, value, accent = "text-slate-900" }) {
    return (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <div className="text-xs text-slate-500 uppercase tracking-wide font-medium">{label}</div>
            <div className={`text-2xl font-bold mt-1 ${accent}`}>{value}</div>
        </div>
    );
}

function MiniStat({ label, value, accent = "text-slate-900" }) {
    return (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center">
            <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
            <div className={`text-sm font-bold mt-0.5 ${accent}`}>{value}</div>
        </div>
    );
}

function ResultBadge({ result }) {
    const styles = {
        win: "bg-blue-50 text-blue-700 border-blue-200",
        loss: "bg-rose-50 text-rose-600 border-rose-200",
        draw: "bg-slate-100 text-slate-600 border-slate-200",
    };
    return (
        <span
            className={`capitalize text-xs font-medium px-2.5 py-0.5 rounded-full border ${styles[result] || styles.draw
                }`}
        >
            {result}
        </span>
    );
}