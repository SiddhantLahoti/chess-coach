import io
import math
import os
import shutil
import chess
import chess.engine
import chess.pgn

STOCKFISH_PATH = (
    os.getenv("STOCKFISH_PATH")
    or shutil.which("stockfish")
    or "/usr/games/stockfish"
)

ALL_CLASSES = [
    "book",
    "great",
    "best",
    "excellent",
    "good",
    "inaccuracy",
    "mistake",
    "miss",
    "blunder",
]


def _score_to_pawns(score: chess.engine.PovScore, perspective: chess.Color) -> float:
    rel = score.pov(perspective)
    cp = rel.score(mate_score=1000)
    return round(cp / 100.0, 2)


def _win_prob(pawns: float) -> float:
    """Convert pawn evaluation into a 0-100 win probability (Lichess-style curve)."""
    cp = max(-1000, min(1000, pawns * 100))
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * cp)) - 1)


def _move_accuracy(win_prob_drop: float) -> float:
    drop = max(0.0, win_prob_drop)
    acc = 103.1668 * math.exp(-0.04354 * drop) - 3.1669
    return max(0.0, min(100.0, acc))


def _get_phase(move_number: int) -> str:
    if move_number <= 10:
        return "opening"
    if move_number <= 30:
        return "middlegame"
    return "endgame"


def _format_pv(board: chess.Board, pv: list[chess.Move], max_moves: int = 4) -> list[str]:
    temp = board.copy()
    san_moves = []
    for m in pv[:max_moves]:
        if not temp.is_legal(m):
            break
        san_moves.append(temp.san(m))
        temp.push(m)
    return san_moves


def _classify_move(
    wp_drop: float,
    is_best: bool,
    move_number: int,
    eval_drop: float,
    gap_to_second: float,
    prev_opponent_blundered: bool,
) -> tuple[str, list[str]]:
    """Classify a move using expected-points drop (0-100 scale)."""
    tags = []

    # Book heuristic for early low-loss opening moves
    if move_number <= 6 and wp_drop <= 3.5 and eval_drop <= 0.4:
        return "book", tags

    if gap_to_second >= 1.5 and wp_drop <= 2.5:
        tags.append("only_move")
    elif gap_to_second <= 0.35:
        tags.append("multiple_good")

    if is_best and gap_to_second >= 1.5:
        return "great", tags
    if is_best or wp_drop <= 0.5:
        return "best", tags
    if wp_drop <= 2.0:
        return "excellent", tags
    if wp_drop <= 5.0:
        return "good", tags
    if wp_drop <= 10.0:
        return "inaccuracy", tags
    if wp_drop <= 20.0:
        if prev_opponent_blundered:
            return "miss", tags
        return "mistake", tags

    if prev_opponent_blundered and eval_drop >= 2.0:
        tags.append("missed_punish")
    return "blunder", tags


def _empty_counts() -> dict[str, int]:
    return {k: 0 for k in ALL_CLASSES}


def analyze_game_full(
    pgn_text: str,
    player_color: str,
    depth: int = 12,
    top_n: int = 3,
    multipv: int = 3,
) -> dict:
    """Scan the full game for both sides with MultiPV=3 candidates & move classifications."""
    game = chess.pgn.read_game(io.StringIO(pgn_text))
    if game is None:
        raise ValueError("Could not parse PGN.")

    target_color = chess.WHITE if player_color.lower() == "white" else chess.BLACK
    board = game.board()
    limit = chess.engine.Limit(depth=depth)

    eval_curve = [
        {
            "ply": 0,
            "move_number": 0,
            "san": "Start",
            "side": None,
            "eval_white": 0.0,
            "eval_drop": 0.0,
            "win_prob_drop": 0.0,
            "classification": None,
            "tags": [],
            "best_move": None,
            "top_moves": [],
        }
    ]

    mistakes = []
    player_accuracies = []
    opponent_accuracies = []
    move_breakdown = {
        "player": _empty_counts(),
        "opponent": _empty_counts(),
    }
    phase_drops = {"opening": 0.0, "middlegame": 0.0, "endgame": 0.0}
    prev_blundered = False

    with chess.engine.SimpleEngine.popen_uci(STOCKFISH_PATH) as engine:
        ply = 0
        for move in game.mainline_moves():
            ply += 1
            move_number = board.fullmove_number
            mover_color = board.turn
            is_player_turn = mover_color == target_color
            side = "player" if is_player_turn else "opponent"
            played_san = board.san(move)
            is_forced = board.legal_moves.count() == 1
            fen_before = board.fen()

            # Get top N Stockfish candidates before the move
            infos = engine.analyse(board, limit, multipv=multipv)
            if isinstance(infos, dict):
                infos = [infos]

            top_moves = []
            for info in infos:
                pv = info.get("pv", [])
                if not pv:
                    continue
                san_line = _format_pv(board, pv, max_moves=4)
                top_moves.append(
                    {
                        "move": san_line[0],
                        "eval": _score_to_pawns(info["score"], mover_color),
                        "line": san_line,
                    }
                )

            best_info = infos[0]
            best_pv = best_info.get("pv", [])
            best_move_san = top_moves[0]["move"] if top_moves else played_san
            best_line = top_moves[0]["line"] if top_moves else [played_san]
            score_before = _score_to_pawns(best_info["score"], mover_color)
            wp_before = _win_prob(score_before)

            gap_to_second = 0.0
            if len(top_moves) >= 2:
                gap_to_second = round(top_moves[0]["eval"] - top_moves[1]["eval"], 2)

            board.push(move)

            is_best = bool(best_pv and move == best_pv[0])
            if is_best:
                score_after = score_before
                eval_white = _score_to_pawns(best_info["score"], chess.WHITE)
                drop = 0.0
                wp_drop = 0.0
            else:
                # Re-use top_moves score if the played move was already in MultiPV
                matched = next((m for m in top_moves if m["move"] == played_san), None)
                if matched:
                    score_after = matched["eval"]
                    eval_white = round(score_after if mover_color == chess.WHITE else -score_after, 2)
                else:
                    info_after = engine.analyse(board, limit)
                    score_after = _score_to_pawns(info_after["score"], mover_color)
                    eval_white = _score_to_pawns(info_after["score"], chess.WHITE)

                drop = round(max(0.0, score_before - score_after), 2)
                wp_drop = round(max(0.0, wp_before - _win_prob(score_after)), 2)

            if is_forced:
                classification = "best"
                tags = ["forced"]
            else:
                classification, tags = _classify_move(
                    wp_drop=wp_drop,
                    is_best=is_best,
                    move_number=move_number,
                    eval_drop=drop,
                    gap_to_second=gap_to_second,
                    prev_opponent_blundered=prev_blundered,
                )

            acc = _move_accuracy(wp_drop)
            if is_player_turn:
                player_accuracies.append(acc)
            else:
                opponent_accuracies.append(acc)

            move_breakdown[side][classification] += 1

            if is_player_turn and classification in ("inaccuracy", "mistake", "miss", "blunder"):
                phase_drops[_get_phase(move_number)] += drop
                mistakes.append(
                    {
                        "move_number": move_number,
                        "fen": fen_before,
                        "played_move": played_san,
                        "best_move": best_move_san,
                        "best_line": best_line,
                        "eval_drop": drop,
                        "classification": classification,
                        "top_moves": top_moves,
                        "tags": tags,
                    }
                )

            eval_curve.append(
                {
                    "ply": ply,
                    "move_number": move_number,
                    "san": played_san,
                    "side": side,
                    "eval_white": eval_white,
                    "eval_drop": drop,
                    "win_prob_drop": wp_drop,
                    "classification": classification,
                    "tags": tags,
                    "best_move": best_move_san,
                    "top_moves": top_moves,
                }
            )

            prev_blundered = classification in ("mistake", "blunder")

    mistakes.sort(key=lambda m: m["eval_drop"], reverse=True)
    avg_accuracy = round(sum(player_accuracies) / len(player_accuracies), 1) if player_accuracies else 0.0
    opp_accuracy = round(sum(opponent_accuracies) / len(opponent_accuracies), 1) if opponent_accuracies else 0.0
    weakest_phase = max(phase_drops, key=phase_drops.get) if sum(phase_drops.values()) > 0 else "none"

    p_counts = move_breakdown["player"]
    summary = {
        "accuracy": avg_accuracy,
        "opponent_accuracy": opp_accuracy,
        "counts": {
            "blunder": p_counts["blunder"],
            "mistake": p_counts["mistake"] + p_counts["miss"],
            "inaccuracy": p_counts["inaccuracy"],
        },
        "move_breakdown": move_breakdown,
        "phase_drops": {k: round(v, 2) for k, v in phase_drops.items()},
        "weakest_phase": weakest_phase,
        "eval_curve": eval_curve,
    }

    return {
        "blunders": mistakes[:top_n],
        "summary": summary,
    }