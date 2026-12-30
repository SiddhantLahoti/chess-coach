from fastapi import FastAPI, Depends
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import Base, engine, get_db
from app import models  # noqa: F401 - ensures tables are registered before create_all
from app.routers.players import router as players_router
from app.routers.games import router as games_router

# Create tables on startup
Base.metadata.create_all(bind=engine)

app = FastAPI(title="AI Chess Coach API")
app.include_router(players_router)
app.include_router(games_router)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/api/health")
def health_check(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"status": "ok", "database": "connected"}