import * as ort from "onnxruntime-web";

// Serve WASM binaries from CDN so Vite doesn't need extra copy plugins
ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/";
ort.env.wasm.numThreads = 1;

const CACHE_NAME = "maia2-models-v1";
const sessions = {};
let moveVocab = null;

// Elo bucket mapping used by Maia-2 (1100 to 2000+ in 100-pt steps)
function eloToCategory(elo = 1500) {
    const clamped = Math.max(1100, Math.min(2000, Number(elo) || 1500));
    return Math.round((clamped - 1100) / 100);
}

async function fetchWithCache(url) {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(url);
    if (cached) return cached;

    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Missing model file: ${url} (${res.status}). Place Maia-2 ONNX files in frontend/public/models/.`);
    }
    await cache.put(url, res.clone());
    return res;
}

async function loadModel(modelType = "rapid") {
    const key = modelType === "blitz" || modelType === "bullet" ? "blitz" : "rapid";
    if (sessions[key] && moveVocab) return { session: sessions[key], vocab: moveVocab };

    self.postMessage({ type: "status", message: `Loading Maia-2 (${key})...` });

    const modelUrl = `/models/maia2_${key}.onnx`;
    const vocabUrl = `/models/maia2_moves.json`;

    const [modelRes, vocabRes] = await Promise.all([
        fetchWithCache(modelUrl),
        moveVocab ? Promise.resolve(null) : fetchWithCache(vocabUrl),
    ]);

    const modelBuffer = await modelRes.arrayBuffer();
    if (vocabRes) {
        moveVocab = await vocabRes.json();
    }

    sessions[key] = await ort.InferenceSession.create(modelBuffer, {
        executionProviders: ["wasm"],
    });

    self.postMessage({ type: "ready", modelType: key });
    return { session: sessions[key], vocab: moveVocab };
}

// 18-channel 8x8 board tensor (6 own pieces, 6 opp pieces, turn, 4 castling, en-passant)
// Mirrors board vertically when Black is to move so the model always predicts from bottom->top
function fenToBoardTensor(fen) {
    const [placement, turn, castling] = fen.split(" ");
    const isBlack = turn === "b";
    const data = new Float32Array(18 * 8 * 8);

    const pieceOrder = isBlack
        ? { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5, P: 6, N: 7, B: 8, R: 9, Q: 10, K: 11 }
        : { P: 0, N: 1, B: 2, R: 3, Q: 4, K: 5, p: 6, n: 7, b: 8, r: 9, q: 10, k: 11 };

    const ranks = placement.split("/");
    for (let r = 0; r < 8; r++) {
        let file = 0;
        for (const ch of ranks[r]) {
            if (ch >= "1" && ch <= "8") {
                file += Number(ch);
            } else {
                const plane = pieceOrder[ch];
                if (plane !== undefined) {
                    const row = isBlack ? 7 - r : r;
                    data[plane * 64 + row * 8 + file] = 1.0;
                }
                file += 1;
            }
        }
    }

    // Channel 12: side to move (1s after mirroring = player to move)
    data.fill(1.0, 12 * 64, 13 * 64);

    // Channels 13-16: castling rights
    const cFlags = isBlack
        ? [castling.includes("k"), castling.includes("q"), castling.includes("K"), castling.includes("Q")]
        : [castling.includes("K"), castling.includes("Q"), castling.includes("k"), castling.includes("q")];

    cFlags.forEach((flag, idx) => {
        if (flag) data.fill(1.0, (13 + idx) * 64, (14 + idx) * 64);
    });

    return { tensor: new ort.Tensor("float32", data, [1, 18, 8, 8]), isBlack };
}

function mirrorUciMove(uci) {
    if (!uci || uci.length < 4) return uci;
    const f1 = uci[0];
    const r1 = 9 - Number(uci[1]);
    const f2 = uci[2];
    const r2 = 9 - Number(uci[3]);
    const promo = uci.slice(4);
    return `${f1}${r1}${f2}${r2}${promo}`;
}

function softmaxTopK(logits, legalUciSet, vocab, isBlack, k = 3) {
    const candidates = [];
    for (let i = 0; i < logits.length; i++) {
        const rawUci = vocab[i];
        const actualUci = isBlack ? mirrorUciMove(rawUci) : rawUci;
        if (legalUciSet.has(actualUci)) {
            candidates.push({ uci: actualUci, logit: logits[i] });
        }
    }
    if (candidates.length === 0) return [];

    const maxLogit = Math.max(...candidates.map((c) => c.logit));
    const exps = candidates.map((c) => ({ ...c, e: Math.exp(c.logit - maxLogit) }));
    const sumExp = exps.reduce((acc, c) => acc + c.e, 0);

    return exps
        .map((c) => ({ uci: c.uci, prob: Number(((c.e / sumExp) * 100).toFixed(1)) }))
        .sort((a, b) => b.prob - a.prob)
        .slice(0, k);
}

self.onmessage = async (event) => {
    const { id, type, payload } = event.data;
    try {
        if (type === "preload") {
            await loadModel(payload.modelType);
            self.postMessage({ id, ok: true });
            return;
        }

        if (type === "predict") {
            const { fen, playerElo, opponentElo, legalMovesUci, modelType } = payload;
            const { session, vocab } = await loadModel(modelType);
            const { tensor: boards, isBlack } = fenToBoardTensor(fen);

            const eloSelf = new ort.Tensor("int64", BigInt64Array.from([BigInt(eloToCategory(playerElo))]), [1]);
            const eloOppo = new ort.Tensor("int64", BigInt64Array.from([BigInt(eloToCategory(opponentElo ?? playerElo))]), [1]);

            const feeds = {
                boards,
                elos_self: eloSelf,
                elos_oppo: eloOppo,
            };

            const outputs = await session.run(feeds);
            const logitsKey = Object.keys(outputs)[0];
            const logits = outputs[logitsKey].data;

            const topMoves = softmaxTopK(logits, new Set(legalMovesUci), vocab, isBlack, 3);
            self.postMessage({ id, ok: true, topMoves });
        }
    } catch (err) {
        self.postMessage({ id, ok: false, error: err.message });
    }
};