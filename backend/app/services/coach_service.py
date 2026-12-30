import json
import logging
import os
import re
import time
import chess
import httpx

logger = logging.getLogger(__name__)

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"


PIECE_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
}


def _material_balance(board: chess.Board, color: chess.Color) -> int:
    total = 0
    for piece_type, value in PIECE_VALUES.items():
        total += len(board.pieces(piece_type, color)) * value
        total -= len(board.pieces(piece_type, not color)) * value
    return total


def get_board_facts(fen: str, played_move_san: str, best_move_san: str) -> dict:
    """Extract deterministic board facts using python-chess so the LLM does not hallucinate."""
    board = chess.Board(fen)
    player_color = board.turn
    enemy_color = not player_color

    facts = {
        "in_check_before": board.is_check(),
        "material_balance_pawns": _material_balance(board, player_color),
        "played_move_is_capture": False,
        "played_move_gives_check": False,
        "hanging_pieces_after_blunder": [],
        "best_move_is_capture": False,
        "best_move_gives_check": False,
    }

    try:
        played_move = board.parse_san(played_move_san)
        facts["played_move_is_capture"] = board.is_capture(played_move)
        after_played = board.copy()
        after_played.push(played_move)
        facts["played_move_gives_check"] = after_played.is_check()

        hanging = []
        for square, piece in after_played.piece_map().items():
            if piece.color == player_color and piece.piece_type != chess.KING:
                if after_played.is_attacked_by(enemy_color, square) and not after_played.is_attacked_by(
                    player_color, square
                ):
                    hanging.append(f"{chess.piece_name(piece.piece_type)} on {chess.square_name(square)}")
        facts["hanging_pieces_after_blunder"] = hanging[:4]
    except Exception:
        pass

    try:
        best_move = board.parse_san(best_move_san)
        facts["best_move_is_capture"] = board.is_capture(best_move)
        after_best = board.copy()
        after_best.push(best_move)
        facts["best_move_gives_check"] = after_best.is_check()
    except Exception:
        pass

    return facts


def _extract_json(text: str) -> dict:
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1:
            cleaned = cleaned[start : end + 1]
    return json.loads(cleaned)


def _is_daily_quota_error(err: httpx.HTTPStatusError) -> bool:
    text = (err.response.text or "").lower()
    return any(k in text for k in ("per day", "daily", "rpd", "quota exceeded"))


def _get_retry_delay(err: httpx.HTTPStatusError, default: float = 2.0) -> float:
    header = err.response.headers.get("retry-after")
    if header:
        try:
            return min(float(header), 8.0)
        except ValueError:
            pass
    return default


def _call_gemini(prompt: str) -> tuple[dict, str]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()

    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not set.")

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": "You are a clear, practical chess coach. Output valid JSON only."},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.3,
    }

    last_error = ""
    for attempt in range(2):
        try:
            with httpx.Client(timeout=30.0) as client:
                res = client.post(GEMINI_URL, headers=headers, json=payload)
                res.raise_for_status()
                raw = res.json()["choices"][0]["message"]["content"]
            return _extract_json(raw), f"gemini ({model})"
        except httpx.HTTPStatusError as err:
            status = err.response.status_code
            last_error = f"HTTP {status}"
            if status in (429, 503) and attempt == 0 and not _is_daily_quota_error(err):
                delay = _get_retry_delay(err, default=2.0)
                logger.warning("Gemini returned %s, retrying in %.1fs...", status, delay)
                time.sleep(delay)
                continue
            break
        except Exception as err:
            last_error = str(err)
            break

    raise RuntimeError(f"Gemini request failed: {last_error}")


def _build_game_prompt(
    opening_name: str,
    player_color: str,
    result: str,
    blunders: list[dict],
    analysis_summary: dict | None = None,
    maia_summary: dict | None = None,
) -> str:
    enriched = []
    for b in blunders:
        facts = get_board_facts(b["fen"], b["played_move"], b["best_move"])
        enriched.append(
            {
                "move_number": b["move_number"],
                "played_move": b["played_move"],
                "best_move": b["best_move"],
                "best_line": b.get("best_line") or [b["best_move"]],
                "top_stockfish_candidates": b.get("top_moves") or [{"move": b["best_move"]}],
                "eval_drop_pawns": b["eval_drop"],
                "classification": b["classification"],
                "tags": b.get("tags") or [],
                "verified_board_facts": facts,
            }
        )

    compact_summary = {}
    if analysis_summary:
        compact_summary = {
            "accuracy": analysis_summary.get("accuracy"),
            "opponent_accuracy": analysis_summary.get("opponent_accuracy"),
            "phase_drops": analysis_summary.get("phase_drops"),
            "weakest_phase": analysis_summary.get("weakest_phase"),
            "player_move_counts": (analysis_summary.get("move_breakdown") or {}).get("player"),
        }

    expected_moves = ", ".join(f"Move {b['move_number']} ({b['played_move']})" for b in blunders)

    return (
        "You are a detailed, practical chess coach reviewing a real game with an improving player.\n"
        f"Game: Opening={opening_name}, Color={player_color}, Result={result}.\n"
        f"Stockfish Summary: {json.dumps(compact_summary)}\n"
        f"Maia-2 Human Alignment: {json.dumps(maia_summary or {})}\n"
        f"Critical Moments (use ONLY these verified facts, lines, and moves):\n{json.dumps(enriched, indent=2)}\n\n"
        "CRITICAL RULES:\n"
        f"- You MUST include one entry in `blunder_explanations` for EVERY critical moment listed here: {expected_moves}.\n"
        "- Do NOT write vague generic advice. Reference actual moves, candidate alternatives, and the concrete `best_line` sequences given above.\n"
        "- Mention concrete examples of how the position changed (e.g., hanging piece square, check vs. quiet move, why the played move loses initiative).\n"
        "- Do NOT invent pieces, squares, or tactics that are not supported by `verified_board_facts` or `best_line`.\n\n"
        "Respond ONLY with valid JSON matching this exact structure:\n"
        "{\n"
        '  "summary": "2-3 sentence specific takeaway referencing accuracy, weakest phase, and the decisive moves.",\n'
        '  "game_story": {\n'
        '    "opening": "1-2 specific sentences on how the opening phase went.",\n'
        '    "turning_point": "2 sentences naming the exact move numbers where control shifted and why.",\n'
        '    "finish": "1-2 sentences on how the game ended and what decided the result."\n'
        "  },\n"
        '  "patterns_noticed": [\n'
        '    "Concrete pattern 1 observed in this game with move reference.",\n'
        '    "Concrete pattern 2 observed in this game with move reference."\n'
        "  ],\n"
        '  "practical_takeaway": "1 specific habit or checklist to apply in the next game.",\n'
        '  "blunder_explanations": [\n'
        "    {\n"
        '      "move_number": 14,\n'
        '      "played_move": "Kd7",\n'
        '      "best_move": "Kf8",\n'
        '      "concept_tag": "King Safety | Hanging Piece | Missed Tactic | Passive Move | Endgame Slip",\n'
        '      "what_went_wrong": "1-2 concrete sentences referencing the actual consequence from verified_board_facts.",\n'
        '      "better_plan": "1-2 sentences referencing the actual best_line or top_stockfish_candidates and why it is stronger/more practical.",\n'
        '      "what_to_think": "1 sharp checklist question to ask before making this kind of move again."\n'
        "    }\n"
        "  ]\n"
        "}"
    )


def generate_coach_note(
    opening_name: str,
    player_color: str,
    result: str,
    blunders: list[dict],
    analysis_summary: dict | None = None,
    maia_summary: dict | None = None,
) -> dict:
    prompt = _build_game_prompt(
        opening_name, player_color, result, blunders, analysis_summary, maia_summary
    )
    parsed, provider = _call_gemini(prompt)

    payload = {
        "game_story": parsed.get("game_story") or {},
        "patterns_noticed": parsed.get("patterns_noticed") or [],
        "practical_takeaway": parsed.get("practical_takeaway", ""),
        "items": parsed.get("blunder_explanations") or [],
    }
    return {
        "summary": parsed.get("summary", ""),
        "blunder_explanations": payload,
        "provider": provider,
    }


def generate_player_report(username: str, aggregated_stats: dict) -> dict:
    prompt = (
        f"You are writing a concise, honest Player DNA Scouting Report for chess player '{username}'.\n"
        "Base EVERY point strictly on these aggregated Stockfish + game statistics:\n"
        f"{json.dumps(aggregated_stats, indent=2)}\n\n"
        "Respond ONLY with valid JSON matching this exact structure:\n"
        "{\n"
        '  "playing_style": "2 sentences describing their style backed by the stats.",\n'
        '  "biggest_strength": "1-2 sentences naming their clearest strength from the numbers.",\n'
        '  "top_weakness": "1-2 sentences naming the #1 habit or phase costing them games.",\n'
        '  "focus_plan": [\n'
        '    "Actionable step 1 for the next week.",\n'
        '    "Actionable step 2 for the next week.",\n'
        '    "Actionable step 3 for the next week."\n'
        "  ]\n"
        "}"
    )
    parsed, provider = _call_gemini(prompt)
    return {
        "report": parsed,
        "provider": provider,
    }