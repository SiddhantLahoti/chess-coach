import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import { Chessboard } from "react-chessboard";
import { analyzeGame, fetchGameDetails, getCoachNote, saveMaiaSummary } from "../services/api";
import { analyzeGameWithMaia, getMaiaBadge, predictHumanLine } from "../services/maiaService";
const CLASS_ORDER = [
    { key: "book", label: "Book", color: "text-amber-700", dot: "bg-amber-400" },
    { key: "great", label: "Great", color: "text-cyan-700", dot: "bg-cyan-500" },
    { key: "best", label: "Best", color: "text-blue-600", dot: "bg-blue-500" },
    { key: "excellent", label: "Excellent", color: "text-emerald-700", dot: "bg-emerald-500" },
    { key: "good", label: "Good", color: "text-green-700", dot: "bg-green-500" },
    { key: "inaccuracy", label: "Inaccuracy", color: "text-sky-700", dot: "bg-sky-500" },
    { key: "mistake", label: "Mistake", color: "text-amber-700", dot: "bg-amber-500" },
    { key: "miss", label: "Miss", color: "text-orange-700", dot: "bg-orange-500" },
    { key: "blunder", label: "Blunder", color: "text-rose-600", dot: "bg-rose-500" },
];

const CLASS_DOT = Object.fromEntries(CLASS_ORDER.map((c) => [c.key, c.dot]));

function parsePgnMoves(pgnText) {
    if (!pgnText) return [{ ply: 0, fen: new Chess().fen(), san: "Start", moveNumber: 0, color: null }];
    try {
        const loader = new Chess();
        loader.loadPgn(pgnText);
        const history = loader.history({ verbose: true });

        const replay = new Chess();
        const list = [{ ply: 0, fen: replay.fen(), san: "Start", moveNumber: 0, color: null }];
        history.forEach((m, i) => {
            replay.move(m);
            list.push({
                ply: i + 1,
                fen: replay.fen(),
                san: m.san,
                moveNumber: Math.floor(i / 2) + 1,
                color: m.color,
            });
        });
        return list;
    } catch {
        return [{ ply: 0, fen: new Chess().fen(), san: "Start", moveNumber: 0, color: null }];
    }
}

export default function GameAnalysisView({ game, onBack, onGameAnalyzed }) {
    const [moves, setMoves] = useState([]);
    const [currentPly, setCurrentPly] = useState(0);
    const [customFen, setCustomFen] = useState(null);
    const [customLabel, setCustomLabel] = useState("");
    const [orientation, setOrientation] = useState(game?.player_color === "black" ? "black" : "white");

    const [blunders, setBlunders] = useState([]);
    const [summary, setSummary] = useState(null);
    const [cached, setCached] = useState(null);
    const [playerElo, setPlayerElo] = useState(game?.player_elo || null);

    const [maiaByPly, setMaiaByPly] = useState({});
    const [maiaSummary, setMaiaSummary] = useState(null);

    const [humanLineByPly, setHumanLineByPly] = useState({});
    const [loadingHumanLine, setLoadingHumanLine] = useState(false);

    const [coachNote, setCoachNote] = useState(null);
    const [coachProvider, setCoachProvider] = useState("");

    const [activeTab, setActiveTab] = useState("stats");
    const [selectedClassFilter, setSelectedClassFilter] = useState(null);

    // Unified pipeline state
    const [analyzing, setAnalyzing] = useState(false);
    const [progress, setProgress] = useState(0);
    const [progressLabel, setProgressLabel] = useState("");
    const [error, setError] = useState("");

    useEffect(() => {
        if (!game) return;
        let active = true;

        setOrientation(game.player_color === "black" ? "black" : "white");
        setError("");
        setCustomFen(null);
        setCustomLabel("");
        setBlunders([]);
        setSummary(null);
        setCached(null);
        setCoachNote(null);
        setCoachProvider("");
        setSelectedClassFilter(null);
        setCurrentPly(0);
        setMaiaByPly({});
        setMaiaSummary(null);
        setAnalyzing(false);
        setProgress(0);
        setProgressLabel("");
        setHumanLineByPly({});
        setLoadingHumanLine(false);

        fetchGameDetails(game.id)
            .then((data) => {
                if (!active) return;
                setPlayerElo(data.player_elo || null);
                const parsed = parsePgnMoves(data.pgn);
                setMoves(parsed);
                if (data.analysis_results?.length > 0) setBlunders(data.analysis_results);
                if (data.analysis_summary) {
                    setSummary(data.analysis_summary);
                    setCached(true);
                    setActiveTab("stats");
                } else {
                    setActiveTab("moves");
                }
                if (data.coach_note) {
                    setCoachNote(data.coach_note);
                    setCoachProvider("cache");
                }
                if (data.maia_summary) setMaiaSummary(data.maia_summary);
                if (data.maia_by_ply) setMaiaByPly(data.maia_by_ply);
            })
            .catch((err) => {
                if (active) setError(err.message);
            });

        return () => {
            active = false;
        };
    }, [game]);

    const evalByPly = useMemo(() => {
        const map = {};
        (summary?.eval_curve || []).forEach((pt) => {
            map[pt.ply] = pt;
        });
        return map;
    }, [summary]);

    const activeMove = moves[currentPly] || moves[0];
    const activeEvalPoint = evalByPly[currentPly] || null;
    const activeMaiaMoves = maiaByPly[currentPly] || [];
    const activeMaiaBadge = getMaiaBadge(activeEvalPoint, activeMaiaMoves);
    const activeHumanLine = humanLineByPly[currentPly] || null;

    useEffect(() => {
        if (!moves.length || currentPly <= 0) return;
        if (humanLineByPly[currentPly]) return;
        if (!maiaByPly[currentPly]?.length) return;

        const prevMove = moves[currentPly - 1];
        if (!prevMove?.fen) return;

        let cancelled = false;
        setLoadingHumanLine(true);

        predictHumanLine(prevMove.fen, playerElo || 1500, game.time_control, 4)
            .then((res) => {
                if (cancelled || !res.line.length) return;
                setHumanLineByPly((prev) => ({ ...prev, [currentPly]: res }));
            })
            .catch(() => {
                // Silently ignore if model isn't loaded yet
            })
            .finally(() => {
                if (!cancelled) setLoadingHumanLine(false);
            });

        return () => {
            cancelled = true;
        };
    }, [currentPly, moves, maiaByPly, humanLineByPly, playerElo, game?.time_control]);
    const boardFen =
        customFen ||
        activeMove?.fen ||
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const currentEvalWhite = activeEvalPoint?.eval_white ?? 0;

    function goToPly(ply) {
        if (ply < 0 || ply >= moves.length) return;
        setCustomFen(null);
        setCustomLabel("");
        setCurrentPly(ply);
    }

    function jumpToBlunder(blunder, previewSan = null, label = "") {
        const matchPly = moves.findIndex(
            (m) =>
                m.moveNumber === blunder.move_number &&
                m.color === (game.player_color === "black" ? "b" : "w")
        );
        if (matchPly > 0) setCurrentPly(matchPly - 1);

        if (previewSan) {
            try {
                const chess = new Chess(blunder.fen);
                chess.move(previewSan);
                setCustomFen(chess.fen());
                setCustomLabel(label || previewSan);
                return;
            } catch {
                // Fallback to base position
            }
        }
        setCustomFen(blunder.fen);
        setCustomLabel(`Before Move ${blunder.move_number}`);
    }

    function handlePieceDrop({ sourceSquare, targetSquare }) {
        if (!targetSquare) return false;
        try {
            const chess = new Chess(boardFen === "start" ? undefined : boardFen);
            const move = chess.move({ from: sourceSquare, to: targetSquare, promotion: "q" });
            if (!move) return false;
            setCustomFen(chess.fen());
            setCustomLabel(`Exploring: ${move.san}`);
            return true;
        } catch {
            return false;
        }
    }

    // Unified pipeline: runs Stockfish + Maia-2 simultaneously, then generates AI Report
    async function handleRunFullAnalysis(force = false) {
        if (moves.length < 2) return;
        setAnalyzing(true);
        setError("");
        setProgress(10);
        setProgressLabel("Running engine & human move analysis...");

        try {
            const stockfishPromise = analyzeGame(game.id, force);

            const maiaPromise = analyzeGameWithMaia(
                moves,
                game.player_color,
                playerElo || 1500,
                game.time_control,
                {},
                (done, total) => {
                    const pct = 15 + Math.round((done / Math.max(1, total)) * 45);
                    setProgress((prev) => Math.max(prev, Math.min(pct, 60)));
                }
            ).catch((err) => {
                console.warn("Human move analysis skipped:", err.message)
                return null;
            });

            const [sfRes, maiaRes] = await Promise.all([stockfishPromise, maiaPromise]);

            setProgress(70);
            setProgressLabel("Saving evaluations & human alignment...");

            const newSummary = sfRes.analysis_summary || null;
            const newBlunders = sfRes.blunders || [];

            if (maiaRes?.summary) {
                setMaiaByPly(maiaRes.byPly);
                setMaiaSummary(maiaRes.summary);
                await saveMaiaSummary(game.id, maiaRes.summary, maiaRes.byPly).catch(() => { });
            }

            setProgress(82);
            setProgressLabel("Generating game coaching report...");

            let reportRes = null;
            if (newBlunders.length > 0) {
                reportRes = await getCoachNote(game.id, force);
            }

            // Reveal everything cleanly once the pipeline completes
            setSummary(newSummary);
            setBlunders(newBlunders);
            setCached(sfRes.cached);
            if (reportRes) {
                setCoachNote({
                    summary: reportRes.summary,
                    blunder_explanations: reportRes.blunder_explanations || {},
                });
                setCoachProvider(reportRes.provider || (reportRes.cached ? "cache" : "llm"));
            }

            onGameAnalyzed?.(game.id);
            setProgress(100);
            setProgressLabel("Done!");
            setActiveTab("stats");
        } catch (err) {
            setError(err.message);
        } finally {
            setAnalyzing(false);
        }
    }

    const normalizedCoach = useMemo(() => {
        if (!coachNote) return null;
        const raw = coachNote.blunder_explanations;
        if (Array.isArray(raw)) {
            return { game_story: null, patterns_noticed: [], practical_takeaway: "", items: raw };
        }
        return {
            game_story: raw?.game_story || null,
            patterns_noticed: raw?.patterns_noticed || [],
            practical_takeaway: raw?.practical_takeaway || "",
            items: raw?.items || [],
        };
    }, [coachNote]);

    function getExplanationFor(blunder, idx) {
        const list = normalizedCoach?.items || [];
        return (
            list.find(
                (item) =>
                    Number(item.move_number) === Number(blunder.move_number) &&
                    item.played_move === blunder.played_move
            ) ||
            list.find((item) => Number(item.move_number) === Number(blunder.move_number)) ||
            list[idx] ||
            null
        );
    }

    const movePairs = useMemo(() => {
        const pairs = [];
        for (let i = 1; i < moves.length; i += 2) {
            pairs.push({
                number: moves[i].moveNumber,
                white: moves[i],
                black: moves[i + 1] || null,
            });
        }
        return pairs;
    }, [moves]);

    const filteredBreakdownMoves = useMemo(() => {
        if (!selectedClassFilter || !summary?.eval_curve) return [];
        return summary.eval_curve.filter(
            (pt) => pt.ply > 0 && pt.classification === selectedClassFilter
        );
    }, [selectedClassFilter, summary]);

    const moveBreakdown = summary?.move_breakdown || null;

    return (
        <div className="space-y-5">
            {/* Header Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                <div>
                    <button
                        type="button"
                        onClick={onBack}
                        className="text-xs text-slate-500 hover:text-slate-900 mb-1.5 cursor-pointer"
                    >
                        &larr; Back to Profile
                    </button>
                    <h2 className="text-lg font-semibold text-slate-900">{game.opening_name}</h2>
                    <p className="text-xs sm:text-sm text-slate-500 capitalize mt-0.5">
                        Game #{game.id} &middot; {game.player_color}
                        {playerElo ? ` (${playerElo})` : ""} &middot; {game.result} &middot; {game.time_control}
                        {cached !== null && !analyzing && (
                            <span className="ml-2 text-slate-500">
                                &middot;{" "}
                                <strong className={cached ? "text-blue-600" : "text-amber-600"}>
                                    {cached ? "Cached" : "Fresh"}
                                </strong>
                            </span>
                        )}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {!summary ? (
                        <button
                            type="button"
                            onClick={() => handleRunFullAnalysis(false)}
                            disabled={analyzing}
                            className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs sm:text-sm font-medium px-5 py-2.5 rounded-lg transition cursor-pointer"
                        >
                            {analyzing ? "Analyzing..." : "Analyze Game"}
                        </button>
                    ) : (
                        <>
                            {maiaSummary && (
                                <span className="text-xs font-medium px-3 py-1.5 rounded-lg bg-orange-50 text-orange-700 border border-orange-200">
                                    Human Alignment: {maiaSummary.human_alignment}%
                                </span>
                            )}
                            <button
                                type="button"
                                onClick={() => handleRunFullAnalysis(true)}
                                disabled={analyzing}
                                className="bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-900 text-xs sm:text-sm font-medium px-4 py-2 rounded-lg border border-slate-200 transition cursor-pointer"
                            >
                                {analyzing ? "Re-analyzing..." : "Re-analyze"}
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Unified Pipeline Progress Bar */}
            {analyzing && (
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-blue-600">{progressLabel}</span>
                        <span className="text-slate-500 font-mono">{progress}%</span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-50 border border-slate-200 rounded-full overflow-hidden">
                        <div
                            className="h-full bg-gradient-to-r from-blue-600 via-sky-400 to-rose-400 transition-all duration-300"
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                </div>
            )}

            {error && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm px-4 py-3 rounded-lg">
                    {error}
                </div>
            )}

            {/* Main 2-Zone Workspace: Board Center/Left + 3-Tab Analysis Panel Right */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Board Column (eval bar + board + controls + Stockfish & Maia pills all INSIDE this column) */}
                <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                        <span className="font-medium text-slate-900">
                            {customLabel ||
                                (!activeMove
                                    ? "Loading game..."
                                    : activeMove.ply === 0
                                        ? "Starting Position"
                                        : `Move ${activeMove.moveNumber}: ${activeMove.san}`)}
                        </span>
                        <span className="text-slate-500">Drag pieces to explore</span>
                    </div>

                    <div className="flex gap-2.5 items-stretch justify-center">
                        <EvalBar evalWhite={currentEvalWhite} flipped={orientation === "black"} />
                        <div className="flex-1 max-w-[460px] aspect-square rounded-lg overflow-hidden border border-slate-200">
                            <Chessboard
                                options={{
                                    position: boardFen,
                                    boardOrientation: orientation,
                                    onPieceDrop: handlePieceDrop,
                                }}
                            />
                        </div>
                    </div>

                    {/* Replay Controls */}
                    <div className="grid grid-cols-5 gap-1.5 pt-1">
                        <ControlButton label="|<" onClick={() => goToPly(0)} disabled={currentPly === 0 && !customFen} />
                        <ControlButton label="<" onClick={() => goToPly(currentPly - 1)} disabled={currentPly === 0 && !customFen} />
                        <ControlButton label=">" onClick={() => goToPly(currentPly + 1)} disabled={currentPly >= moves.length - 1} />
                        <ControlButton label=">|" onClick={() => goToPly(moves.length - 1)} disabled={currentPly >= moves.length - 1} />
                        <ControlButton
                            label="Flip"
                            onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}
                        />
                    </div>

                    {/* Live Stockfish Pill */}
                    {activeEvalPoint && activeEvalPoint.ply > 0 && (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                                <span className="text-slate-500">Move:</span>
                                <span className="font-semibold text-slate-900">{activeEvalPoint.san}</span>
                                {activeEvalPoint.classification && (
                                    <ClassificationBadge type={activeEvalPoint.classification} />
                                )}
                                {activeMaiaBadge && (
                                    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${activeMaiaBadge.style}`}>
                                        {activeMaiaBadge.label}
                                    </span>
                                )}
                            </div>
                            <div className="text-slate-500">
                                Best:{" "}
                                <span className="font-mono text-blue-600">
                                    {activeEvalPoint.best_move || "—"}
                                </span>
                                {activeEvalPoint.eval_drop > 0 && (
                                    <span className="text-amber-600 ml-1.5">
                                        (-{activeEvalPoint.eval_drop})
                                    </span>
                                )}
                            </div>
                        </div>
                    )}


                </div>

                {/* Right Panel: 3 Clean Tabs */}
                <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="flex border-b border-slate-200 bg-slate-50">
                        <TabButton
                            label="Stats & Breakdown"
                            active={activeTab === "stats"}
                            onClick={() => setActiveTab("stats")}
                        />
                        <TabButton
                            label="Moves & Lines"
                            active={activeTab === "moves"}
                            onClick={() => setActiveTab("moves")}
                        />
                        <TabButton
                            label="AI Report"
                            active={activeTab === "coach"}
                            onClick={() => setActiveTab("coach")}
                        />
                    </div>

                    <div className="p-4 max-h-[600px] overflow-y-auto space-y-4">
                        {/* TAB 1: STATS & BREAKDOWN */}
                        {activeTab === "stats" && (
                            <>
                                {!summary ? (
                                    <div className="text-center py-12 space-y-3">
                                        <p className="text-sm text-slate-500">
                                            Click <strong>Analyze Game</strong> above to analyze the game, compare human move patterns, and generate your coaching report.
                                        </p>
                                    </div>
                                ) : (
                                    <>
                                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                                            <MiniStat label="You" value={`${summary.accuracy}%`} accent="text-blue-600" />
                                            <MiniStat
                                                label="Opponent"
                                                value={summary.opponent_accuracy != null ? `${summary.opponent_accuracy}%` : "—"}
                                                accent="text-slate-900"
                                            />
                                            <MiniStat label="Blunders" value={summary.counts?.blunder ?? 0} accent="text-rose-600" />
                                            <MiniStat label="Mistakes" value={summary.counts?.mistake ?? 0} accent="text-amber-600" />
                                            <MiniStat
                                                label="Weakest"
                                                value={summary.weakest_phase || "—"}
                                                accent="text-slate-900 capitalize"
                                            />
                                        </div>

                                        {summary.eval_curve?.length > 1 && (
                                            <EvalGraph
                                                curve={summary.eval_curve}
                                                currentPly={currentPly}
                                                onSelectPly={goToPly}
                                            />
                                        )}

                                        {moveBreakdown && (
                                            <div className="overflow-x-auto">
                                                <table className="w-full text-sm">
                                                    <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                                                        <tr>
                                                            <th className="py-2 text-left">Classification</th>
                                                            <th className="py-2 text-center text-blue-600">You</th>
                                                            <th className="py-2 text-center text-slate-700">Opponent</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100">
                                                        {CLASS_ORDER.map((item) => {
                                                            const pVal = moveBreakdown.player?.[item.key] ?? 0;
                                                            const oVal = moveBreakdown.opponent?.[item.key] ?? 0;
                                                            const isSelected = selectedClassFilter === item.key;
                                                            return (
                                                                <tr
                                                                    key={item.key}
                                                                    onClick={() =>
                                                                        setSelectedClassFilter(isSelected ? null : item.key)
                                                                    }
                                                                    className={`cursor-pointer transition ${isSelected ? "bg-blue-50" : "hover:bg-slate-50"
                                                                        }`}
                                                                >
                                                                    <td className={`py-2 flex items-center gap-2 font-medium ${item.color}`}>
                                                                        <span className={`w-2.5 h-2.5 rounded-full ${item.dot}`} />
                                                                        {item.label}
                                                                    </td>
                                                                    <td className="py-2 text-center font-semibold text-slate-900">
                                                                        {pVal}
                                                                    </td>
                                                                    <td className="py-2 text-center text-slate-500">
                                                                        {oVal}
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })}
                                                    </tbody>
                                                </table>
                                            </div>
                                        )}

                                        {selectedClassFilter && (
                                            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="capitalize font-semibold text-slate-900">
                                                        {selectedClassFilter} moves ({filteredBreakdownMoves.length})
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedClassFilter(null)}
                                                        className="text-slate-500 hover:text-slate-900 cursor-pointer"
                                                    >
                                                        Clear
                                                    </button>
                                                </div>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {filteredBreakdownMoves.length === 0 ? (
                                                        <span className="text-xs text-slate-500">
                                                            No moves in this category.
                                                        </span>
                                                    ) : (
                                                        filteredBreakdownMoves.map((m) => (
                                                            <button
                                                                key={m.ply}
                                                                type="button"
                                                                onClick={() => goToPly(m.ply)}
                                                                className="text-xs px-2.5 py-1 rounded bg-white hover:bg-blue-50 border border-slate-200 text-slate-900 cursor-pointer"
                                                            >
                                                                <span className="text-slate-500 mr-1">{m.move_number}.</span>
                                                                {m.san}
                                                                <span className="text-[10px] text-slate-500 ml-1">
                                                                    ({m.side === "player" ? "you" : "opp"})
                                                                </span>
                                                            </button>
                                                        ))
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}
                            </>
                        )}

                        {/* TAB 2: MOVES & STOCKFISH/MAIA LINES */}
                        {activeTab === "moves" && (
                            <div className="space-y-3">
                                {/* Active Move Engine & Human Lines Card */}
                                {activeEvalPoint && activeEvalPoint.ply > 0 && (
                                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
                                        <div className="flex items-center justify-between">
                                            <span className="font-semibold text-slate-900">
                                                Move {activeEvalPoint.move_number}: {activeEvalPoint.san}
                                            </span>
                                            {activeEvalPoint.classification && (
                                                <ClassificationBadge type={activeEvalPoint.classification} />
                                            )}
                                        </div>
                                        {activeEvalPoint.top_moves?.length > 0 && (
                                            <div className="space-y-1">
                                                <div className="text-[10px] uppercase text-slate-500">Engine Top Lines</div>
                                                {activeEvalPoint.top_moves.map((tm, i) => (
                                                    <div key={`${tm.move}-${i}`} className="flex justify-between gap-2 font-mono text-[11px]">
                                                        <span className="text-slate-700 truncate">
                                                            {i + 1}. {tm.line?.join(" ") || tm.move}
                                                        </span>
                                                        <span className="text-blue-600 shrink-0">
                                                            {tm.eval > 0 ? `+${tm.eval}` : tm.eval}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                        {activeMaiaMoves.length > 0 && (
                                            <div className="pt-1.5 border-t border-slate-200 space-y-2">
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="text-[10px] uppercase text-slate-500">
                                                        Likely Human Moves (~{playerElo || 1500})
                                                    </div>
                                                    {activeMaiaBadge && (
                                                        <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${activeMaiaBadge.style}`}>
                                                            {activeMaiaBadge.label}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="flex flex-wrap gap-1.5">
                                                    {activeMaiaMoves.map((m) => (
                                                        <span
                                                            key={m.uci}
                                                            className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-slate-200 text-orange-700"
                                                        >
                                                            {m.san} ({m.prob}%)
                                                        </span>
                                                    ))}
                                                </div>

                                                <div className="text-[11px]">
                                                    <div className="text-[10px] uppercase text-slate-500 mb-0.5">
                                                        Practical Human Line
                                                    </div>
                                                    {activeHumanLine?.line?.length ? (
                                                        <div className="font-mono text-orange-700">
                                                            {activeHumanLine.line.join(" ")}
                                                            {activeHumanLine.firstMoveProb != null && (
                                                                <span className="text-slate-500 ml-1.5">
                                                                    (starts {activeHumanLine.firstMoveProb}%)
                                                                </span>
                                                            )}
                                                        </div>
                                                    ) : loadingHumanLine ? (
                                                        <span className="text-slate-500">Calculating human line...</span>
                                                    ) : (
                                                        <span className="text-slate-400">—</span>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Move Pairs List */}
                                <div className="space-y-1 text-sm">
                                    {movePairs.length === 0 && (
                                        <p className="text-slate-500 text-center py-6">No moves loaded.</p>
                                    )}
                                    {movePairs.map((pair) => (
                                        <div key={pair.number} className="grid grid-cols-12 items-center gap-1">
                                            <span className="col-span-2 text-xs text-slate-500">{pair.number}.</span>
                                            <MoveButton
                                                move={pair.white}
                                                evalPoint={evalByPly[pair.white.ply]}
                                                active={!customFen && currentPly === pair.white.ply}
                                                onClick={() => goToPly(pair.white.ply)}
                                            />
                                            {pair.black ? (
                                                <MoveButton
                                                    move={pair.black}
                                                    evalPoint={evalByPly[pair.black.ply]}
                                                    active={!customFen && currentPly === pair.black.ply}
                                                    onClick={() => goToPly(pair.black.ply)}
                                                />
                                            ) : (
                                                <span className="col-span-5" />
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* TAB 3: DETAILED AI REPORT (includes critical moments inline) */}
                        {activeTab === "coach" && (
                            <div className="space-y-4">
                                {!coachNote ? (
                                    <div className="text-center py-12">
                                        <p className="text-sm text-slate-500">
                                            Run <strong>Analyze Game</strong> above to generate your detailed AI coaching report.
                                        </p>
                                    </div>
                                ) : (
                                    <>
                                        <div className="bg-blue-50/60 border border-blue-200 rounded-lg p-4 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <span className="text-xs font-semibold uppercase tracking-wide text-blue-700">
                                                    Game Summary
                                                </span>
                                            </div>
                                            <p className="text-sm text-slate-900 leading-relaxed">{coachNote.summary}</p>

                                            {normalizedCoach?.game_story && (
                                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-xs">
                                                    <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                                                        <div className="text-slate-500 uppercase font-semibold mb-1">Opening</div>
                                                        <p className="text-slate-700 leading-relaxed">
                                                            {normalizedCoach.game_story.opening}
                                                        </p>
                                                    </div>
                                                    <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                                                        <div className="text-slate-500 uppercase font-semibold mb-1">Turning Point</div>
                                                        <p className="text-slate-700 leading-relaxed">
                                                            {normalizedCoach.game_story.turning_point}
                                                        </p>
                                                    </div>
                                                    <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                                                        <div className="text-slate-500 uppercase font-semibold mb-1">Finish</div>
                                                        <p className="text-slate-700 leading-relaxed">
                                                            {normalizedCoach.game_story.finish}
                                                        </p>
                                                    </div>
                                                </div>
                                            )}

                                            {normalizedCoach?.patterns_noticed?.length > 0 && (
                                                <div className="bg-slate-50 border border-slate-200 rounded p-3 space-y-1.5 text-xs">
                                                    <div className="text-slate-500 uppercase font-semibold">Patterns Noticed</div>
                                                    <ul className="list-disc list-inside text-slate-700 space-y-1">
                                                        {normalizedCoach.patterns_noticed.map((p, i) => (
                                                            <li key={i}>{p}</li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}

                                            {normalizedCoach?.practical_takeaway && (
                                                <div className="bg-blue-50 border border-blue-200 rounded p-2.5 text-xs text-blue-800">
                                                    <strong className="uppercase mr-1.5">Rule of Thumb:</strong>
                                                    {normalizedCoach.practical_takeaway}
                                                </div>
                                            )}
                                        </div>

                                        {blunders.map((b, idx) => {
                                            const exp = getExplanationFor(b, idx);
                                            return (
                                                <div
                                                    key={`${b.move_number}-${idx}`}
                                                    className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2.5"
                                                >
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                                                            <span className="uppercase text-slate-500">Move {b.move_number}:</span>
                                                            <span className="text-rose-600">{b.played_move}</span>
                                                            <span className="text-slate-500">&rarr;</span>
                                                            <span className="text-blue-600">{b.best_move}</span>
                                                            <span className="text-amber-600">(-{b.eval_drop})</span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5">
                                                            {exp?.concept_tag && (
                                                                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                                                    {exp.concept_tag}
                                                                </span>
                                                            )}
                                                            <ClassificationBadge type={b.classification} />
                                                        </div>
                                                    </div>

                                                    {b.best_line?.length > 1 && (
                                                        <div className="text-xs text-slate-500">
                                                            Engine line:{" "}
                                                            <span className="text-slate-900 font-mono">{b.best_line.join(" ")}</span>
                                                        </div>
                                                    )}

                                                    {exp?.what_went_wrong ? (
                                                        <div className="space-y-1.5 text-sm text-slate-700 leading-relaxed">
                                                            <p><strong className="text-rose-600/90 text-xs uppercase mr-1">What went wrong:</strong>{exp.what_went_wrong}</p>
                                                            {exp.better_plan && (
                                                                <p><strong className="text-blue-600/90 text-xs uppercase mr-1">Better plan:</strong>{exp.better_plan}</p>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <p className="text-sm text-slate-700 leading-relaxed">
                                                            {exp?.explanation || "Re-analyze this game to generate a detailed explanation for this move."}
                                                        </p>
                                                    )}

                                                    {exp?.what_to_think && (
                                                        <p className="text-xs text-orange-800 bg-orange-50 border border-orange-200 rounded px-2.5 py-1.5">
                                                            <strong>What to think:</strong> {exp.what_to_think}
                                                        </p>
                                                    )}

                                                    <div className="flex flex-wrap gap-2 pt-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => jumpToBlunder(b)}
                                                            className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-900 px-2.5 py-1 rounded border border-slate-200 cursor-pointer"
                                                        >
                                                            View Position
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => jumpToBlunder(b, b.played_move, `Played: ${b.played_move}`)}
                                                            className="text-xs bg-rose-50 hover:bg-rose-100 text-rose-700  px-2.5 py-1 rounded border border-rose-200 cursor-pointer"
                                                        >
                                                            My Move ({b.played_move})
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => jumpToBlunder(b, b.best_move, `Best: ${b.best_move}`)}
                                                            className="text-xs bg-blue-50 hover:bg-blue-100 text-blue-700  px-2.5 py-1 rounded border border-blue-200 cursor-pointer"
                                                        >
                                                            Best ({b.best_move})
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

function EvalBar({ evalWhite, flipped }) {
    const clamped = Math.max(-8, Math.min(8, evalWhite));
    const whitePct = Math.round(((clamped + 8) / 16) * 100);
    const label = evalWhite > 0 ? `+${evalWhite.toFixed(1)}` : evalWhite.toFixed(1);

    return (
        <div className="w-6 flex flex-col justify-between bg-slate-50 border border-slate-200 rounded overflow-hidden relative shrink-0">
            <div
                className={`w-full transition-all duration-300 ${flipped ? "bg-zinc-100" : "bg-zinc-800"}`}
                style={{ height: `${flipped ? whitePct : 100 - whitePct}%` }}
            />
            <div
                className={`w-full transition-all duration-300 ${flipped ? "bg-zinc-800" : "bg-zinc-100"}`}
                style={{ height: `${flipped ? 100 - whitePct : whitePct}%` }}
            />
            <span className="absolute inset-x-0 bottom-1 text-center text-[9px] font-bold text-emerald-500">
                {label}
            </span>
        </div>
    );
}

function EvalGraph({ curve, currentPly, onSelectPly }) {
    const width = 500;
    const height = 80;
    const midY = height / 2;
    const maxPly = Math.max(1, curve.length - 1);

    const points = curve
        .map((pt, i) => {
            const x = (i / maxPly) * width;
            const clamped = Math.max(-8, Math.min(8, pt.eval_white));
            const y = midY - (clamped / 8) * (midY - 6);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ");

    const activeX = (Math.min(currentPly, maxPly) / maxPly) * width;

    return (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-2">
            <svg
                viewBox={`0 0 ${width} ${height}`}
                className="w-full h-20 cursor-pointer"
                onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    onSelectPly(Math.round(ratio * maxPly));
                }}
            >
                <line x1="0" y1={midY} x2={width} y2={midY} stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 3" />
                <polyline fill="none" stroke="#2563eb" strokeWidth="2" points={points} />
                <line x1={activeX} y1="0" x2={activeX} y2={height} stroke="#f43f5e" strokeWidth="1.5" />
            </svg>
        </div>
    );
}

function ControlButton({ label, onClick, disabled }) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className="bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-900 text-xs font-medium py-2 rounded-md border border-slate-200 transition cursor-pointer"
        >
            {label}
        </button>
    );
}

function MiniStat({ label, value, accent = "text-slate-900" }) {
    return (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-center">
            <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
            <div className={`text-sm font-bold mt-0.5 ${accent}`}>{value}</div>
        </div>
    );
}

function TabButton({ label, active, onClick }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`flex-1 px-3 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition cursor-pointer whitespace-nowrap ${active
                ? "border-blue-600 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
        >
            {label}
        </button>
    );
}

function MoveButton({ move, evalPoint, active, onClick }) {
    const dotColor = evalPoint?.classification ? CLASS_DOT[evalPoint.classification] : null;

    return (
        <button
            type="button"
            onClick={onClick}
            className={`col-span-5 flex items-center justify-between px-2.5 py-1 rounded text-left transition cursor-pointer ${active
                ? "bg-blue-50 text-blue-700 border border-blue-200"
                : "hover:bg-blue-50 text-slate-900 border border-transparent"
                }`}
        >
            <span>{move.san}</span>
            {dotColor && <span className={`w-2 h-2 rounded-full ${dotColor}`} />}
        </button>
    );
}

function ClassificationBadge({ type }) {
    const styles = {
        book: "bg-amber-50 text-amber-700 border-amber-200",
        great: "bg-cyan-50 text-cyan-700 border-cyan-200",
        best: "bg-blue-50 text-blue-700 border-blue-200",
        excellent: "bg-emerald-50 text-emerald-700 border-emerald-200",
        good: "bg-green-50 text-green-700 border-green-200",
        inaccuracy: "bg-sky-50 text-sky-700 border-sky-200",
        mistake: "bg-amber-50 text-amber-700 border-amber-200",
        miss: "bg-orange-50 text-orange-700 border border-orange-200",
        blunder: "bg-rose-50 text-rose-700 border-rose-200",
    };
    return (
        <span
            className={`capitalize text-[11px] font-medium px-2 py-0.5 rounded-full border ${styles[type] || styles.inaccuracy
                }`}
        >
            {type}
        </span>
    );
}