import { useEffect, useState } from "react";
import HomeView from "./components/HomeView";
import ProfileView from "./components/ProfileView";
import GameAnalysisView from "./components/GameAnalysisView";

const STORAGE_KEY = "chess_coach_profile";

function loadSavedProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const saved = loadSavedProfile();

  const [platform, setPlatform] = useState(saved?.platform || "chesscom");
  const [username, setUsername] = useState(saved?.username || "");
  const [stats, setStats] = useState(saved?.stats || null);
  const [games, setGames] = useState(saved?.games || []);
  const [syncMessage, setSyncMessage] = useState(saved?.syncMessage || "");
  const [selectedGame, setSelectedGame] = useState(null);

  useEffect(() => {
    if (!stats) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ platform, username, stats, games, syncMessage })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [platform, username, stats, games, syncMessage]);

  function handleProfileLoaded({ platform: p, username: u, stats: s, games: g, syncMessage: msg }) {
    setPlatform(p);
    setUsername(u);
    setStats(s);
    setGames(g);
    setSyncMessage(msg);
    setSelectedGame(null);
  }

  function handleSwitchPlayer() {
    localStorage.removeItem(STORAGE_KEY);
    setUsername("");
    setStats(null);
    setGames([]);
    setSyncMessage("");
    setSelectedGame(null);
  }

  function handleGameAnalyzed(gameId) {
    setGames((prev) =>
      prev.map((g) => (g.id === gameId ? { ...g, is_analyzed: true } : g))
    );
  }

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-50 via-white to-rose-50/40 text-slate-900">
      <header className="border-b border-slate-200/80 bg-white/85 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSelectedGame(null)}
            className="font-bold text-base tracking-tight text-slate-900 cursor-pointer flex items-center gap-1.5"
          >
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-linear-to-tr from-blue-600 to-rose-400" />
            AI <span className="text-blue-600">Chess Coach</span>
          </button>

          {stats && (
            <button
              type="button"
              onClick={handleSwitchPlayer}
              className="text-xs font-medium text-slate-600 hover:text-blue-700 px-3 py-1.5 rounded-lg border border-slate-200 hover:border-blue-200 hover:bg-blue-50/60 transition cursor-pointer"
            >
              New Search
            </button>
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        {!stats ? (
          <HomeView onProfileLoaded={handleProfileLoaded} />
        ) : !selectedGame ? (
          <ProfileView
            platform={platform}
            username={username}
            stats={stats}
            games={games}
            syncMessage={syncMessage}
            onProfileLoaded={handleProfileLoaded}
            onSelectGame={setSelectedGame}
            onSwitchPlayer={handleSwitchPlayer}
          />
        ) : (
          <GameAnalysisView
            game={selectedGame}
            onBack={() => setSelectedGame(null)}
            onGameAnalyzed={handleGameAnalyzed}
          />
        )}
      </main>
    </div>
  );
}