

# AI Chess Coach

**Live Demo:** [https://chess-coach-smoky.vercel.app/](https://chess-coach-smoky.vercel.app/)

AI Chess Coach is a full-stack web app that helps chess players understand **why** they make mistakes by comparing two things side by side:
1. **Engine Truth (Stockfish):** What is objectively the best move?
2. **Human Reality (Maia-2):** What moves do real humans around your rating actually play?

On top of that, it turns the engine numbers into plain-English coaching notes using Gemini AI—grounded with verified board facts from `python-chess` so the coach cannot make up fake pieces or illegal moves.

---

## Why This Project Exists

Most chess review sites only show you what a superhuman engine wants you to play. Those moves are often hard for a club player to spot or understand. AI Chess Coach bridges that gap by showing:
- Your **Stockfish accuracy**, evaluation graph, move classifications, and weakest game phase.
- **Maia-2's top 3 human-likely moves** and a **4-ply Practical Human Line** running right inside your browser (no GPU server needed).
- Smart position tags:
  - **Natural Trap:** A tempting human move that Stockfish flags as a mistake or blunder.
  - **Practical Choice:** A solid engine move that humans also naturally play.
  - **Hard to Spot:** An "only move" that very few humans would find.
- A **grounded AI coaching report** explaining the story of the game, patterns noticed, what went wrong, and a concrete checklist question for next time.

---

## How Information Flows

```text
Chess.com / Lichess API
         │
         ▼
  FastAPI Backend (Render) ◄───► PostgreSQL Database (Neon)
   ├─ Syncs & stores games        (caches games, Stockfish evals,
   ├─ Runs Stockfish (depth=12)    Maia-2 data, AI reports;
   ├─ Extracts python-chess facts  auto-cleans old analyses
   └─ Calls Gemini (with retries)  after 7 days)
         │
         ▼
  React + Vite Frontend (Vercel)
   ├─ Displays stats, board, eval graph & AI report
   └─ Runs Maia-2 (ONNX Runtime Web) in a Web Worker
      directly inside the user's browser

```

**Step-by-step when you analyze a game:**

1. You enter a Chess.com or Lichess username. The backend fetches recent games and saves them in PostgreSQL.
2. When you click **Analyze Game**, two things run at the same time:
* **Backend (Render):** Stockfish scans every move with MultiPV=3, computes accuracy and phase drops, and saves the results to Neon.
* **Browser (Vercel):** Maia-2 runs locally via ONNX Runtime Web inside a Web Worker, predicting the top 3 human moves for every position at your Elo rating. The model files are cached in your browser so they only download once.


3. The backend sends the verified board facts (checks, captures, hanging pieces, and engine lines) to **Gemini (`gemini-3.5-flash-lite`)** to generate a structured coaching report. If Gemini is temporarily rate-limited, the app still shows your Stockfish and Maia-2 analysis cleanly instead of crashing.
4. Everything is saved in PostgreSQL so reopening an analyzed game loads instantly. A lightweight **7-day TTL cleanup** runs automatically during game syncs to keep database storage tidy while keeping your synced game list.

---

## Where It Is Deployed

| Layer | Service | Role |
| --- | --- | --- |
| **Frontend + Maia-2 Models** | **Vercel** | Serves the React + Vite app and static Maia-2 `.onnx` files over a global CDN |
| **Backend + Stockfish** | **Render (Docker)** | Runs FastAPI, Stockfish, `python-chess`, and Gemini requests |
| **Database** | **Neon (PostgreSQL)** | Stores synced games, Stockfish evaluations, Maia-2 predictions, and AI reports |

> **Note on first load:** Because the backend runs on Render's free tier, it goes to sleep after 15 minutes of inactivity. The very first request after a break may take ~30–60 seconds to wake up. After that, responses are fast.

---

## How to Use

1. Open [chess-coach-smoky.vercel.app](https://chess-coach-smoky.vercel.app/).
2. Choose **Chess.com** or **Lichess**, enter a username (or click one of the **Quick try** buttons), and click **Analyze Player**.
3. On the **Profile Page**, view your overall stats, Recent Form & streak, Elo rating snapshot, White vs. Black breakdown, Time Control stats, Top Openings, and Best/Tough openings.
4. Click **Analyze Game** next to any game in **Recent Games**.
5. Inside the **Game Analysis Workspace**:
* Use the **Stats & Breakdown** tab to view accuracy, the interactive evaluation graph, and clickable move classifications.
* Use the **Moves & Lines** tab to step through the game and compare **Engine Top Lines** vs. **Likely Human Moves** and the **Practical Human Line**.
* Use the **AI Report** tab to read the game summary, turning point, patterns noticed, and detailed breakdown of your biggest mistakes with jump-to-board buttons.
* Drag pieces directly on the chessboard to explore any variation.


6. After analyzing one or more games, go back to your **Profile Page** to view your automatically generated **Player DNA Scouting Report**.

---

## Tech Stack

* **Frontend:** React, Vite, Tailwind CSS, `chess.js`, `react-chessboard`, `onnxruntime-web` (Web Worker + Cache API)
* **Backend:** Python 3.11, FastAPI, SQLAlchemy, `psycopg2-binary`, `httpx`, `python-chess`, Stockfish
* **AI / ML:** Maia-2 (client-side ONNX inference), Gemini API (`gemini-3.5-flash-lite` with `429`/`503` retry handling and graceful fallback)
* **Database & Infra:** PostgreSQL (Neon), Docker, Docker Compose, Render, Vercel

---

## Project Structure

```text
chess-coach/
├── backend/
│   ├── Dockerfile              # Python 3.11 + Stockfish setup
│   ├── requirements.txt
│   └── app/
│       ├── main.py             # FastAPI app, CORS, table creation, /api/health
│       ├── database.py         # SQLAlchemy engine & session
│       ├── models.py           # Game, AnalysisResult, CoachNote, PlayerReport
│       ├── routers/
│       │   ├── players.py      # Sync, SQL stats, TTL cleanup, Player DNA report
│       │   └── games.py        # Game details, Stockfish analyze, Maia save, AI coach
│       └── services/
│           ├── chess_fetcher.py     # Chess.com & Lichess API client
│           ├── stockfish_service.py # MultiPV=3 scan, accuracy & classifications
│           └── coach_service.py     # python-chess fact extraction + Gemini calls
├── frontend/
│   ├── public/models/          # Maia-2 ONNX model files & move vocabulary
│   └── src/
│       ├── App.jsx
│       ├── components/
│       │   ├── HomeView.jsx
│       │   ├── ProfileView.jsx
│       │   └── GameAnalysisView.jsx
│       ├── services/
│       │   ├── api.js          # Backend API client (uses VITE_API_URL)
│       │   └── maiaService.js  # Maia-2 worker wrapper, badges & 4-ply rollout
│       └── workers/
│           └── maiaWorker.js   # Runs ONNX Runtime Web off the main thread
└── docker-compose.yml          # Local PostgreSQL + FastAPI setup

```

---

## Running Locally

### Prerequisites

* Docker & Docker Compose
* Node.js (v18+)
* A Google AI Studio API key (`GEMINI_API_KEY`)

### 1. Create a `.env` file in the project root

```env
POSTGRES_USER=chess_user
POSTGRES_PASSWORD=chess_pass
POSTGRES_DB=chess_coach
DATABASE_URL=postgresql+psycopg2://chess_user:chess_pass@db:5432/chess_coach

GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite

```

### 2. Start the backend and database

```bash
docker compose up --build

```

The API will be available at `http://localhost:8000` (health check: `http://localhost:8000/api/health`).

### 3. Start the frontend

```bash
cd frontend
npm install
npm run dev

```

Open the local Vite URL shown in your terminal (usually `http://localhost:5173`).

---

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Checks API and PostgreSQL connectivity |
| `POST` | `/api/players/sync` | Fetches recent Chess.com or Lichess games and runs TTL cleanup |
| `GET` | `/api/players/{username}/stats` | Returns overall, color, time control, form, Elo, and opening stats |
| `GET` | `/api/players/{username}/games` | Lists synced games and whether each is analyzed |
| `GET` / `POST` | `/api/players/{username}/report` | Fetches or generates the Player DNA Scouting Report |
| `GET` | `/api/games/{game_id}` | Returns game PGN, Stockfish analysis, Maia-2 data, and AI note |
| `POST` | `/api/games/{game_id}/analyze` | Runs Stockfish analysis (or returns cached results) |
| `POST` | `/api/games/{game_id}/maia` | Saves Maia-2 summary and per-move predictions |
| `POST` | `/api/games/{game_id}/coach` | Generates or returns the cached Gemini coaching report |

---

## Author

Built by **Siddhant Lahoti**.



