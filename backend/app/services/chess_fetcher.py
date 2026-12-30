import re
from datetime import datetime, timezone
import httpx

HEADERS = {"User-Agent": "AI-Chess-Coach/1.0 (contact: dev@example.com)"}


def _extract_opening_from_pgn(pgn: str) -> str:
    # Chess.com puts opening name inside ECOUrl or Opening header
    opening_match = re.search(r'\[Opening "([^"]+)"\]', pgn)
    if opening_match:
        return opening_match.group(1)

    eco_url = re.search(r'\[ECOUrl "https://www\.chess\.com/openings/([^"]+)"\]', pgn)
    if eco_url:
        name = eco_url.group(1).replace("-", " ")
        # Remove trailing move numbers if present
        name = re.split(r"\s\d+\.", name)[0].strip()
        return name

    return "Unknown"


def _map_chesscom_result(code: str) -> str:
    if code == "win":
        return "win"
    if code in ("agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"):
        return "draw"
    return "loss"


def fetch_chesscom_games(username: str, limit: int = 25) -> list[dict]:
    user = username.strip().lower()
    archives_url = f"https://api.chess.com/pub/player/{user}/games/archives"

    with httpx.Client(timeout=15.0, headers=HEADERS) as client:
        arch_res = client.get(archives_url)
        if arch_res.status_code == 404:
            raise ValueError(f"Chess.com user '{username}' not found.")
        arch_res.raise_for_status()

        archives = arch_res.json().get("archives", [])
        games = []

        # Read newest monthly archives first until we have enough games
        for url in reversed(archives):
            res = client.get(url)
            res.raise_for_status()
            month_games = res.json().get("games", [])

            for g in reversed(month_games):
                pgn = g.get("pgn")
                if not pgn or not g.get("url"):
                    continue

                white_user = g.get("white", {}).get("username", "").lower()
                is_white = white_user == user
                side_data = g["white"] if is_white else g["black"]

                played_at = None
                if g.get("end_time"):
                    played_at = datetime.fromtimestamp(g["end_time"], tz=timezone.utc).replace(tzinfo=None)

                games.append({
                    "external_id": f"chesscom:{g['url'].split('/')[-1]}",
                    "platform": "chesscom",
                    "username": user,
                    "pgn": pgn,
                    "opening_name": _extract_opening_from_pgn(pgn),
                    "player_color": "white" if is_white else "black",
                    "player_elo": side_data.get("rating"),
                    "result": _map_chesscom_result(side_data.get("result", "")),
                    "time_control": str(g.get("time_class", "unknown")),
                    "played_at": played_at,
                })
                if len(games) >= limit:
                    return games

    return games


def fetch_lichess_games(username: str, limit: int = 25) -> list[dict]:
    user = username.strip().lower()
    url = f"https://lichess.org/api/games/user/{user}"
    params = {"max": limit, "pgnInJson": "true", "opening": "true"}

    with httpx.Client(timeout=20.0, headers={**HEADERS, "Accept": "application/x-ndjson"}) as client:
        res = client.get(url, params=params)
        if res.status_code == 404:
            raise ValueError(f"Lichess user '{username}' not found.")
        res.raise_for_status()

        import json
        games = []
        for line in res.text.strip().splitlines():
            if not line:
                continue
            g = json.loads(line)
            pgn = g.get("pgn")
            if not pgn or not g.get("id"):
                continue

            white_id = g.get("players", {}).get("white", {}).get("user", {}).get("id", "").lower()
            is_white = white_id == user
            player_color = "white" if is_white else "black"

            winner = g.get("winner")
            if not winner:
                result = "draw"
            elif winner == player_color:
                result = "win"
            else:
                result = "loss"

            opening_name = g.get("opening", {}).get("name", "Unknown")
            played_at = None
            if g.get("createdAt"):
                played_at = datetime.fromtimestamp(g["createdAt"] / 1000, tz=timezone.utc).replace(tzinfo=None)

            side_info = g.get("players", {}).get(player_color, {})
            games.append({
                "external_id": f"lichess:{g['id']}",
                "platform": "lichess",
                "username": user,
                "pgn": pgn,
                "opening_name": opening_name,
                "player_color": player_color,
                "player_elo": side_info.get("rating"),
                "result": result,
                "time_control": str(g.get("speed", "unknown")),
                "played_at": played_at,
            })

    return games