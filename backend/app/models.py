from datetime import datetime, timezone
from sqlalchemy import JSON, Column, ForeignKey, Integer, String, Text, Float, DateTime
from sqlalchemy.orm import relationship
from app.database import Base


class Game(Base):
    __tablename__ = "games"

    id = Column(Integer, primary_key=True, index=True)
    external_id = Column(String, unique=True, index=True, nullable=False)
    platform = Column(String, nullable=False)       # "chesscom" or "lichess"
    username = Column(String, index=True, nullable=False)
    pgn = Column(Text, nullable=False)
    opening_name = Column(String, index=True, default="Unknown")
    player_color = Column(String, nullable=False)   # "white" or "black"
    player_elo = Column(Integer, nullable=True)     # used by Maia-2 in the browser
    result = Column(String, nullable=False)         # "win", "loss", or "draw"
    time_control = Column(String, nullable=True)
    played_at = Column(DateTime, nullable=True)
    analysis_summary = Column(JSON, nullable=True)
    maia_summary = Column(JSON, nullable=True)
    maia_by_ply = Column(JSON, nullable=True)
    analyzed_at = Column(DateTime, nullable=True)

    analysis_results = relationship("AnalysisResult", back_populates="game", cascade="all, delete-orphan")
    coach_note = relationship("CoachNote", back_populates="game", uselist=False, cascade="all, delete-orphan")


class AnalysisResult(Base):
    __tablename__ = "analysis_results"

    id = Column(Integer, primary_key=True, index=True)
    game_id = Column(Integer, ForeignKey("games.id", ondelete="CASCADE"), nullable=False)
    move_number = Column(Integer, nullable=False)
    fen = Column(Text, nullable=False)
    played_move = Column(String, nullable=False)
    best_move = Column(String, nullable=False)
    eval_drop = Column(Float, nullable=False)
    classification = Column(String, nullable=False)  # "inaccuracy", "mistake", "miss", "blunder"
    best_line = Column(JSON, nullable=True)
    top_moves = Column(JSON, nullable=True)          # Stockfish MultiPV=3 candidates
    tags = Column(JSON, nullable=True)               # e.g. ["only_move", "forced"]

    game = relationship("Game", back_populates="analysis_results")


class CoachNote(Base):
    __tablename__ = "coach_notes"

    id = Column(Integer, primary_key=True, index=True)
    game_id = Column(Integer, ForeignKey("games.id", ondelete="CASCADE"), unique=True, nullable=False)
    summary = Column(Text, nullable=False)
    blunder_explanations = Column(JSON, nullable=False)  # stores full structured game report
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    game = relationship("Game", back_populates="coach_note")


class PlayerReport(Base):
    __tablename__ = "player_reports"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True, nullable=False)
    platform = Column(String, nullable=False)
    analyzed_games_count = Column(Integer, nullable=False, default=0)
    aggregated_stats = Column(JSON, nullable=False)
    report_data = Column(JSON, nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))