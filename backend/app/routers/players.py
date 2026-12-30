from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import case, func
from sqlalchemy.orm import Session
from datetime import datetime, timedelta, timezone
from app.models import AnalysisResult, CoachNote, Game, PlayerReport
from app.database import get_db
from app.services.chess_fetcher import fetch_chesscom_games, fetch_lichess_games
from app.services.coach_service import generate_player_report

router = APIRouter(prefix="/api/players", tags=["players"])
ANALYSIS_TTL_DAYS = 7


class SyncRequest(BaseModel):
    platform: str = Field(..., pattern="^(chesscom|lichess)$")
    username: str = Field(..., min_length=1)
    limit: int = Field(default=25, ge=1, le=50)


def _cleanup_expired_analyses(db: Session, days: int = ANALYSIS_TTL_DAYS) -> int:
    """Clear heavy analysis blobs older than `days` while keeping the synced game row."""
    cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=days)
    expired_ids = [
        row[0]
        for row in db.query(Game.id)
        .filter(Game.analyzed_at.isnot(None), Game.analyzed_at < cutoff)
        .all()
    ]
    if not expired_ids:
        return 0

    db.query(AnalysisResult).filter(AnalysisResult.game_id.in_(expired_ids)).delete(synchronize_session=False)
    db.query(CoachNote).filter(CoachNote.game_id.in_(expired_ids)).delete(synchronize_session=False)
    db.query(Game).filter(Game.id.in_(expired_ids)).update(
        {
            Game.analysis_summary: None,
            Game.maia_summary: None,
            Game.maia_by_ply: None,
            Game.analyzed_at: None,
        },
        synchronize_session=False,
    )
    db.commit()
    return len(expired_ids)


@router.post("/sync")
def sync_player_games(payload: SyncRequest, db: Session = Depends(get_db)):
    user = payload.username.strip().lower()
    _cleanup_expired_analyses(db)

    try:
        if payload.platform == "chesscom":
            fetched = fetch_chesscom_games(user, payload.limit)
        else:
            fetched = fetch_lichess_games(user, payload.limit)
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=502, detail=f"Failed to fetch games: {err}")

    if not fetched:
        return {"username": user, "platform": payload.platform, "added": 0, "total_in_db": 0}

    # Find which games already exist so we don't insert duplicates
    ext_ids = [g["external_id"] for g in fetched]
    existing_ids = {
        row[0]
        for row in db.query(Game.external_id).filter(Game.external_id.in_(ext_ids)).all()
    }

    added = 0
    for g in fetched:
        if g["external_id"] in existing_ids:
            continue
        db.add(Game(**g))
        added += 1

    db.commit()

    total_in_db = db.query(func.count(Game.id)).filter(Game.username == user).scalar() or 0
    return {
        "username": user,
        "platform": payload.platform,
        "added": added,
        "total_in_db": total_in_db,
    }


@router.get("/{username}/games")
def get_player_games(username: str, limit: int = 30, db: Session = Depends(get_db)):
    user = username.strip().lower()
    rows = (
        db.query(Game)
        .filter(Game.username == user)
        .order_by(Game.played_at.desc().nullslast(), Game.id.desc())
        .limit(limit)
        .all()
    )

    return [
        {
            "id": g.id,
            "platform": g.platform,
            "opening_name": g.opening_name,
            "player_color": g.player_color,
            "player_elo": g.player_elo,
            "result": g.result,
            "time_control": g.time_control,
            "played_at": g.played_at.isoformat() if g.played_at else None,
            "is_analyzed": g.analysis_summary is not None,
        }
        for g in rows
    ]


@router.get("/{username}/stats")
def get_player_stats(username: str, db: Session = Depends(get_db)):
    user = username.strip().lower()

    wins_expr = func.sum(case((Game.result == "win", 1), else_=0))
    losses_expr = func.sum(case((Game.result == "loss", 1), else_=0))
    draws_expr = func.sum(case((Game.result == "draw", 1), else_=0))

    # 1. Overall totals
    overall_row = (
        db.query(func.count(Game.id), wins_expr, losses_expr, draws_expr)
        .filter(Game.username == user)
        .first()
    )
    total = overall_row[0] or 0
    if total == 0:
        raise HTTPException(status_code=404, detail=f"No synced games found for '{username}'.")

    wins, losses, draws = overall_row[1] or 0, overall_row[2] or 0, overall_row[3] or 0

    # 2. White vs Black breakdown
    color_rows = (
        db.query(Game.player_color, func.count(Game.id), wins_expr, losses_expr, draws_expr)
        .filter(Game.username == user)
        .group_by(Game.player_color)
        .all()
    )
    by_color = [
        {
            "color": color,
            "games": c_total,
            "wins": c_w,
            "losses": c_l,
            "draws": c_d,
            "win_rate": round((c_w / c_total) * 100, 1),
        }
        for color, c_total, c_w, c_l, c_d in color_rows
    ]

    # 3. Top openings (most played first)
    opening_rows = (
        db.query(Game.opening_name, func.count(Game.id), wins_expr, losses_expr, draws_expr)
        .filter(Game.username == user)
        .group_by(Game.opening_name)
        .order_by(func.count(Game.id).desc())
        .limit(10)
        .all()
    )
    openings = [
        {
            "opening_name": name,
            "games": o_total,
            "wins": o_w,
            "losses": o_l,
            "draws": o_d,
            "win_rate": round((o_w / o_total) * 100, 1),
        }
        for name, o_total, o_w, o_l, o_d in opening_rows
    ]

    # 4. By time control (rapid, blitz, bullet, etc.)
    speed_rows = (
        db.query(Game.time_control, func.count(Game.id), wins_expr, losses_expr, draws_expr)
        .filter(Game.username == user)
        .group_by(Game.time_control)
        .order_by(func.count(Game.id).desc())
        .all()
    )
    by_time_control = [
        {
            "time_control": tc or "unknown",
            "games": t_total,
            "wins": t_w,
            "losses": t_l,
            "draws": t_d,
            "win_rate": round((t_w / t_total) * 100, 1),
        }
        for tc, t_total, t_w, t_l, t_d in speed_rows
    ]

    # 5. Recent form (last 10 games) + current streak
    recent_rows = (
        db.query(Game.result, Game.player_elo)
        .filter(Game.username == user)
        .order_by(Game.played_at.desc().nullslast(), Game.id.desc())
        .limit(10)
        .all()
    )
    recent_results = [r[0] for r in recent_rows]
    streak_type = recent_results[0] if recent_results else None
    streak_count = 0
    for res in recent_results:
        if res == streak_type:
            streak_count += 1
        else:
            break

    # 6. Elo rating snapshot across synced games
    elo_row = (
        db.query(func.max(Game.player_elo), func.min(Game.player_elo))
        .filter(Game.username == user, Game.player_elo.isnot(None))
        .first()
    )
    latest_elo = next((r[1] for r in recent_rows if r[1] is not None), None)
    rating_summary = {
        "current": latest_elo,
        "peak": elo_row[0] if elo_row else None,
        "low": elo_row[1] if elo_row else None,
    }

    # 7. Best & worst opening (with at least 2 games played)
    qualified = [o for o in openings if o["games"] >= 2]
    best_opening = max(qualified, key=lambda o: (o["win_rate"], o["games"])) if qualified else None
    worst_opening = min(qualified, key=lambda o: (o["win_rate"], -o["games"])) if qualified else None

    return {
        "username": user,
        "overall": {
            "games": total,
            "wins": wins,
            "losses": losses,
            "draws": draws,
            "win_rate": round((wins / total) * 100, 1),
        },
        "by_color": by_color,
        "openings": openings,
        "by_time_control": by_time_control,
        "recent_form": {
            "results": recent_results,
            "streak_type": streak_type,
            "streak_count": streak_count,
        },
        "rating_summary": rating_summary,
        "best_opening": best_opening,
        "worst_opening": worst_opening,
    }


def _aggregate_analyzed_games(analyzed_games: list[Game]) -> dict:
    total = len(analyzed_games)
    accuracies = []
    phase_totals = {"opening": 0.0, "middlegame": 0.0, "endgame": 0.0}
    class_totals = {}
    by_speed = {}
    maia_scores = []

    for g in analyzed_games:
        s = g.analysis_summary or {}
        if s.get("accuracy") is not None:
            accuracies.append(s["accuracy"])
        for phase, val in (s.get("phase_drops") or {}).items():
            if phase in phase_totals:
                phase_totals[phase] += float(val)
        p_counts = (s.get("move_breakdown") or {}).get("player") or {}
        for k, v in p_counts.items():
            class_totals[k] = class_totals.get(k, 0) + int(v)

        speed = g.time_control or "unknown"
        bucket = by_speed.setdefault(speed, {"games": 0, "blunders": 0, "acc_sum": 0.0})
        bucket["games"] += 1
        bucket["blunders"] += int(p_counts.get("blunder", 0))
        bucket["acc_sum"] += float(s.get("accuracy", 0.0))

        if g.maia_summary and g.maia_summary.get("human_alignment") is not None:
            maia_scores.append(float(g.maia_summary["human_alignment"]))

    speed_summary = {
        k: {
            "games": v["games"],
            "avg_accuracy": round(v["acc_sum"] / v["games"], 1),
            "blunders_per_game": round(v["blunders"] / v["games"], 2),
        }
        for k, v in by_speed.items()
    }

    avg_phases = {k: round(v / total, 2) for k, v in phase_totals.items()}
    weakest_phase = max(avg_phases, key=avg_phases.get) if sum(avg_phases.values()) > 0 else "none"

    return {
        "analyzed_games": total,
        "avg_accuracy": round(sum(accuracies) / len(accuracies), 1) if accuracies else 0.0,
        "avg_phase_drops": avg_phases,
        "weakest_phase": weakest_phase,
        "move_classifications": class_totals,
        "by_time_control": speed_summary,
        "avg_human_alignment": round(sum(maia_scores) / len(maia_scores), 1) if maia_scores else None,
    }


@router.get("/{username}/report")
def get_player_report(username: str, db: Session = Depends(get_db)):
    user = username.strip().lower()
    row = db.query(PlayerReport).filter(PlayerReport.username == user).first()
    analyzed_count = (
        db.query(func.count(Game.id))
        .filter(Game.username == user, Game.analysis_summary.isnot(None))
        .scalar()
        or 0
    )
    if not row:
        return {"exists": False, "analyzed_games_count": analyzed_count}
    return {
        "exists": True,
        "cached": True,
        "analyzed_games_count": analyzed_count,
        "report_games_count": row.analyzed_games_count,
        "aggregated_stats": row.aggregated_stats,
        "report": row.report_data,
    }


@router.post("/{username}/report")
def create_player_report(username: str, force: bool = False, db: Session = Depends(get_db)):
    user = username.strip().lower()
    analyzed_games = (
        db.query(Game)
        .filter(Game.username == user, Game.analysis_summary.isnot(None))
        .all()
    )
    if len(analyzed_games) < 1:
        raise HTTPException(
            status_code=400,
            detail="Analyze at least 1 game with Stockfish before generating a Player DNA report.",
        )

    existing = db.query(PlayerReport).filter(PlayerReport.username == user).first()
    if existing and not force and existing.analyzed_games_count == len(analyzed_games):
        return {
            "cached": True,
            "provider": "cache",
            "analyzed_games_count": existing.analyzed_games_count,
            "aggregated_stats": existing.aggregated_stats,
            "report": existing.report_data,
        }

    aggregated = _aggregate_analyzed_games(analyzed_games)
    try:
        llm_res = generate_player_report(user, aggregated)
    except Exception:
        return {
            "cached": False,
            "provider": "unavailable",
            "analyzed_games_count": len(analyzed_games),
            "aggregated_stats": aggregated,
            "report": {
                "playing_style": "Written scouting report is temporarily busy. Your deterministic stats above are still up to date—try Regenerate in a minute.",
                "biggest_strength": "Unavailable while the AI service is rate-limited.",
                "top_weakness": "Unavailable while the AI service is rate-limited.",
                "focus_plan": [],
            },
        }

    if existing:
        existing.analyzed_games_count = len(analyzed_games)
        existing.aggregated_stats = aggregated
        existing.report_data = llm_res["report"]
    else:
        existing = PlayerReport(
            username=user,
            platform=analyzed_games[0].platform,
            analyzed_games_count=len(analyzed_games),
            aggregated_stats=aggregated,
            report_data=llm_res["report"],
        )
        db.add(existing)

    db.commit()
    return {
        "cached": False,
        "provider": llm_res["provider"],
        "analyzed_games_count": existing.analyzed_games_count,
        "aggregated_stats": existing.aggregated_stats,
        "report": existing.report_data,
    }