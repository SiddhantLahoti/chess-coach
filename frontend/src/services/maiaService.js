import { Chess } from "chess.js";

let worker = null;
let reqId = 1;
const pending = new Map();

function getWorker() {
    if (!worker) {
        worker = new Worker(new URL("../workers/maiaWorker.js", import.meta.url), {
            type: "module",
        });
        worker.onmessage = (e) => {
            const { id, ok, topMoves, error } = e.data;
            if (!id || !pending.has(id)) return;
            const { resolve, reject } = pending.get(id);
            pending.delete(id);
            if (ok) resolve(topMoves);
            else reject(new Error(error));
        };
    }
    return worker;
}

export function predictHumanMoves(fen, playerElo = 1500, modelType = "rapid") {
    const chess = new Chess(fen);
    const legalMoves = chess.moves({ verbose: true });
    const uciToSan = {};
    const legalMovesUci = legalMoves.map((m) => {
        const uci = `${m.from}${m.to}${m.promotion || ""}`;
        uciToSan[uci] = m.san;
        return uci;
    });

    return new Promise((resolve, reject) => {
        const id = reqId++;
        pending.set(id, {
            resolve: (topMoves) =>
                resolve(
                    (topMoves || []).map((t) => ({
                        ...t,
                        san: uciToSan[t.uci] || t.uci,
                    }))
                ),
            reject,
        });

        getWorker().postMessage({
            id,
            type: "predict",
            payload: {
                fen,
                playerElo,
                opponentElo: playerElo,
                legalMovesUci,
                modelType,
            },
        });
    });
}

// Tag a position by comparing Maia-2 human likelihood against Stockfish eval
export function getMaiaBadge(evalPoint, humanTopMoves = []) {
    if (!evalPoint || !humanTopMoves.length) return null;
    const topHuman = humanTopMoves[0];
    const playedHuman = humanTopMoves.find((m) => m.san === evalPoint.san);

    // Natural Trap: player played a very human move that Stockfish flags as Mistake/Blunder
    if (
        playedHuman &&
        playedHuman.prob >= 25 &&
        (evalPoint.classification === "mistake" || evalPoint.classification === "blunder")
    ) {
        return { label: "Natural Trap", style: "bg-rose-950/80 text-rose-300 border-rose-800" };
    }

    // Practical Choice: solid top-2 engine move that is also a top human move
    const matchedEngine = (evalPoint.top_moves || []).find(
        (tm) => tm.move === topHuman.san && Math.abs(tm.eval - (evalPoint.top_moves[0]?.eval ?? 0)) <= 0.35
    );
    if (matchedEngine && topHuman.prob >= 20) {
        return { label: "Practical Choice", style: "bg-teal-950/80 text-teal-300 border-teal-800" };
    }

    // Only Move / Engine Find: best move is rare for humans
    const bestHuman = humanTopMoves.find((m) => m.san === evalPoint.best_move);
    if ((evalPoint.tags || []).includes("only_move") && (!bestHuman || bestHuman.prob < 10)) {
        return { label: "Hard to Spot", style: "bg-violet-950/80 text-violet-300 border-violet-800" };
    }

    return null;
}

// Scan all player moves to compute overall Human Alignment % for the Player DNA report
// Scan all moves (both colors) for likely human moves; compute alignment % on player moves
export async function analyzeGameWithMaia(moves, playerColor, playerElo, modelType, evalByPly, onProgress) {
    const target = playerColor === "black" ? "b" : "w";
    let matchedCount = 0;
    let totalChecked = 0;
    let naturalTraps = 0;
    const byPly = {};

    for (let i = 1; i < moves.length; i++) {
        const move = moves[i];
        const prevFen = moves[i - 1].fen;
        const humanMoves = await predictHumanMoves(prevFen, playerElo, modelType);
        byPly[move.ply] = humanMoves;

        if (move.color === target) {
            totalChecked += 1;
            if (humanMoves.some((m) => m.san === move.san)) {
                matchedCount += 1;
            }
            const badge = getMaiaBadge(evalByPly[move.ply], humanMoves);
            if (badge?.label === "Natural Trap") naturalTraps += 1;
        }

        onProgress?.(i, moves.length - 1);
    }

    const humanAlignment = totalChecked > 0 ? Number(((matchedCount / totalChecked) * 100).toFixed(1)) : 0;

    return {
        byPly,
        summary: {
            human_alignment: humanAlignment,
            natural_traps: naturalTraps,
            checked_moves: totalChecked,
            model_type: modelType === "blitz" || modelType === "bullet" ? "blitz" : "rapid",
            elo_used: playerElo || 1500,
        },
    };
}

// Build a short multi-ply "practical human line" starting from a FEN
export async function predictHumanLine(fen, playerElo = 1500, modelType = "rapid", plies = 4) {
    const chess = new Chess(fen);
    const line = [];
    let firstMoveProb = null;

    for (let i = 0; i < plies; i++) {
        if (chess.isGameOver()) break;

        const topMoves = await predictHumanMoves(chess.fen(), playerElo, modelType);
        if (!topMoves.length) break;

        const bestHuman = topMoves[0];
        if (i === 0) firstMoveProb = bestHuman.prob;

        const applied = chess.move(bestHuman.san);
        if (!applied) break;

        line.push(applied.san);
    }

    return { line, firstMoveProb };
}

