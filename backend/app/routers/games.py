from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AnalysisResult, CoachNote, Game
from app.services.coach_service import generate_coach_note
from app.services.stockfish_service import analyze_game_full
from datetime import datetime, timezone

router = APIRouter(prefix="/api/games", tags=["games"])


class MaiaSummaryPayload(BaseModel):
    maia_summary: dict
    maia_by_ply: dict | None = None


def _serialize_analysis(rows: list[AnalysisResult]) -> list[dict]:
    return [
        {
            "id": r.id,
            "move_number": r.move_number,
            "fen": r.fen,
            "played_move": r.played_move,
            "best_move": r.best_move,
            "best_line": r.best_line or [r.best_move],
            "top_moves": r.top_moves or [],
            "tags": r.tags or [],
            "eval_drop": r.eval_drop,
            "classification": r.classification,
        }
        for r in rows
    ]


@router.get("/{game_id}")
def get_game_details(game_id: int, db: Session = Depends(get_db)):
    game = db.query(Game).filter(Game.id == game_id).first()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found.")

    blunders = (
        db.query(AnalysisResult)
        .filter(AnalysisResult.game_id == game_id)
        .order_by(AnalysisResult.eval_drop.desc())
        .all()
    )

    return {
        "id": game.id,
        "platform": game.platform,
        "username": game.username,
        "opening_name": game.opening_name,
        "player_color": game.player_color,
        "player_elo": game.player_elo,
        "result": game.result,
        "time_control": game.time_control,
        "played_at": game.played_at.isoformat() if game.played_at else None,
        "pgn": game.pgn,
        "analysis_summary": game.analysis_summary,
        "maia_summary": game.maia_summary,
        "maia_by_ply": game.maia_by_ply,
        "analysis_results": _serialize_analysis(blunders),
        "coach_note": (
            {
                "summary": game.coach_note.summary,
                "blunder_explanations": game.coach_note.blunder_explanations,
            }
            if game.coach_note
            else None
        ),
    }


@router.post("/{game_id}/analyze")
def analyze_game(
    game_id: int,
    force: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    game = db.query(Game).filter(Game.id == game_id).first()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found.")

    # Return cached DB results if already analyzed
    existing = (
        db.query(AnalysisResult)
        .filter(AnalysisResult.game_id == game_id)
        .order_by(AnalysisResult.eval_drop.desc())
        .all()
    )
    if existing and game.analysis_summary and not force:
        return {
            "game_id": game.id,
            "cached": True,
            "blunders": _serialize_analysis(existing),
            "analysis_summary": game.analysis_summary,
        }

    if existing and force:
        db.query(AnalysisResult).filter(AnalysisResult.game_id == game_id).delete()
        game.analysis_summary = None
        db.commit()

    try:
        result = analyze_game_full(
            pgn_text=game.pgn,
            player_color=game.player_color,
            depth=12,
            top_n=3,
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Stockfish analysis failed: {err}")

    game.analysis_summary = result["summary"]
    game.analyzed_at = datetime.now(timezone.utc).replace(tzinfo=None)
    saved_rows = []
    for item in result["blunders"]:
        row = AnalysisResult(game_id=game.id, **item)
        db.add(row)
        saved_rows.append(row)

    db.commit()
    for row in saved_rows:
        db.refresh(row)

    return {
        "game_id": game.id,
        "cached": False,
        "blunders": _serialize_analysis(saved_rows),
        "analysis_summary": game.analysis_summary,
    }


@router.post("/{game_id}/maia")
def save_maia_summary(
    game_id: int,
    payload: MaiaSummaryPayload,
    db: Session = Depends(get_db),
):
    game = db.query(Game).filter(Game.id == game_id).first()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found.")
    game.maia_summary = payload.maia_summary
    if payload.maia_by_ply is not None:
        game.maia_by_ply = payload.maia_by_ply
    game.analyzed_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()
    return {
        "game_id": game.id,
        "maia_summary": game.maia_summary,
        "maia_by_ply": game.maia_by_ply,
    }


@router.post("/{game_id}/coach")
def coach_game(
    game_id: int,
    force: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    game = db.query(Game).filter(Game.id == game_id).first()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found.")

    # Return cached coach note from PostgreSQL if available
    if game.coach_note and not force:
        return {
            "game_id": game.id,
            "cached": True,
            "provider": "cache",
            "summary": game.coach_note.summary,
            "blunder_explanations": game.coach_note.blunder_explanations,
        }

    # Ensure Stockfish analysis exists first
    blunder_rows = (
        db.query(AnalysisResult)
        .filter(AnalysisResult.game_id == game_id)
        .order_by(AnalysisResult.eval_drop.desc())
        .all()
    )
    if not blunder_rows:
        raise HTTPException(
            status_code=400,
            detail="Run Stockfish analysis first before requesting coach explanations.",
        )

    blunders = _serialize_analysis(blunder_rows)

    try:
        note = generate_coach_note(
            opening_name=game.opening_name,
            player_color=game.player_color,
            result=game.result,
            blunders=blunders,
            analysis_summary=game.analysis_summary,
            maia_summary=game.maia_summary,
        )
    except Exception:
        return {
            "game_id": game.id,
            "cached": False,
            "provider": "unavailable",
            "summary": "Written coaching is temporarily busy. Engine evaluations and human move analysis are still available—try Re-analyze in a minute.",
            "blunder_explanations": {
                "game_story": None,
                "patterns_noticed": [],
                "practical_takeaway": "",
                "items": [],
            },
        }

    # Replace old note if force=true
    if game.coach_note:
        db.delete(game.coach_note)
        db.commit()

    saved = CoachNote(
        game_id=game.id,
        summary=note["summary"],
        blunder_explanations=note["blunder_explanations"],
    )
    db.add(saved)
    db.commit()

    return {
        "game_id": game.id,
        "cached": False,
        "provider": note["provider"],
        "summary": note["summary"],
        "blunder_explanations": note["blunder_explanations"],
    }