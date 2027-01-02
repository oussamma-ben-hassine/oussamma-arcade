import { useCallback, useEffect, useState } from 'react';
import {
  Crosshair,
  Gamepad2,
  LogIn,
  Rocket,
  Swords,
  Tractor,
  TrainFront,
  Trophy,
  User as UserIcon,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  AuthProviders,
  FinishedRun,
  GameId,
  GameMode,
  LeaderboardResponse,
  MyStatsResponse,
  SubmitScoreResponse,
  User,
} from './types';
import {
  captureTokenFromHash,
  devLogin,
  fetchLeaderboard,
  fetchMe,
  fetchMyStats,
  fetchProviders,
  setToken,
  submitScore,
} from './lib/api';
import { sound } from './lib/audio';
import GameArena from './components/GameArena';
import GalaxiaArena from './components/GalaxiaArena';
import MarioArena from './components/MarioArena';
import SubwayArena from './components/SubwayArena';
import FarmFrenzyArena from './components/FarmFrenzyArena';
import WarcraftArena from './components/WarcraftArena';
import LeaderboardPanel from './components/LeaderboardPanel';
import ProfilePanel from './components/ProfilePanel';

type Tab = 'play' | 'leaderboard' | 'profile';

export default function App() {
  const [tab, setTab] = useState<Tab>('play');
  const [game, setGame] = useState<GameId>('galaxia');
  const [mode, setMode] = useState<GameMode>('galaxia_slow');
  const [muted, setMuted] = useState(false);

  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const [lbLoading, setLbLoading] = useState(false);
  const [myStats, setMyStats] = useState<MyStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [showSandboxModal, setShowSandboxModal] = useState(false);
  const [sandboxName, setSandboxName] = useState('');
  const [sandboxEmail, setSandboxEmail] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const loadLeaderboard = useCallback(async (targetMode: GameMode) => {
    setLbLoading(true);
    try {
      const res = await fetchLeaderboard(targetMode);
      setLeaderboard(res);
    } catch {
      // keep previous leaderboard on transient failure
    } finally {
      setLbLoading(false);
    }
  }, []);

  const loadMyStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const res = await fetchMyStats();
      setMyStats(res);
    } catch {
      setMyStats(null);
    } finally {
      setStatsLoading(false);
    }
  }, []);

  // Bootstrap auth + providers
  useEffect(() => {
    const token = captureTokenFromHash();
    fetchProviders().then(setProviders).catch(() => {});
    if (token) {
      fetchMe()
        .then((res) => {
          setUser(res.user);
          loadMyStats();
        })
        .catch(() => {
          setToken(null);
          setUser(null);
        });
    }
  }, [loadMyStats]);

  // Load leaderboard when mode or user changes
  useEffect(() => {
    loadLeaderboard(mode);
  }, [mode, user, loadLeaderboard]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    sound.muted = next;
  };

  const handleLoginClick = () => {
    setAuthError(null);
    if (providers?.sso_enabled) {
      window.location.href = providers.sso_login_url;
      return;
    }
    if (providers?.sandbox_enabled) {
      setShowSandboxModal(true);
      return;
    }
    // Redirect to SSO start which renders helpful configuration page if client ID isn't set yet
    window.location.href = '/api/auth/sso/oussamma/start';
  };

  const handleSandboxSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await devLogin(sandboxEmail || undefined, sandboxName || undefined);
      setToken(res.token);
      setUser(res.user);
      setShowSandboxModal(false);
      setSandboxEmail('');
      setSandboxName('');
      loadMyStats();
      loadLeaderboard(mode);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Erreur connexion sandbox');
    }
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setMyStats(null);
    setTab('play');
  };

  const handleRunFinished = useCallback(
    async (run: FinishedRun): Promise<SubmitScoreResponse | null> => {
      if (!user) return null;
      const res = await submitScore(run);
      // Refresh leaderboard and personal stats in background
      loadLeaderboard(run.mode);
      loadMyStats();
      return res;
    },
    [user, loadLeaderboard, loadMyStats],
  );

  const champion = leaderboard?.entries[0] ?? null;

  return (
    <div className="app-shell">
      <div className="bg-glow bg-glow-1" />
      <div className="bg-glow bg-glow-2" />

      <header className="topbar">
        <button type="button" className="brand" onClick={() => setTab('play')}>
          <span className="brand-icon">
            <Crosshair size={20} />
          </span>
          <span className="brand-text">
            <strong>Oussamma Arcade</strong>
            <small>arcade.oussamma.tn</small>
          </span>
        </button>

        <nav className="nav-tabs">
          <button
            type="button"
            className={`nav-tab ${tab === 'play' ? 'active' : ''}`}
            onClick={() => setTab('play')}
          >
            <Zap size={15} /> Jouer
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === 'leaderboard' ? 'active' : ''}`}
            onClick={() => setTab('leaderboard')}
          >
            <Trophy size={15} /> Classement
          </button>
          {user && (
            <button
              type="button"
              className={`nav-tab ${tab === 'profile' ? 'active' : ''}`}
              onClick={() => setTab('profile')}
            >
              <UserIcon size={15} /> Profil
            </button>
          )}
        </nav>

        <div className="topbar-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={toggleMute}
            title={muted ? 'Activer le son' : 'Couper le son'}
          >
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>

          {user ? (
            <button type="button" className="user-chip" onClick={() => setTab('profile')}>
              <span className="avatar xs">
                {user.avatar_url ? (
                  <img src={user.avatar_url} alt={user.display_name} />
                ) : (
                  user.display_name.slice(0, 2).toUpperCase()
                )}
              </span>
              <span className="user-chip-name">{user.display_name}</span>
            </button>
          ) : (
            <button type="button" className="btn-primary btn-sm" onClick={handleLoginClick}>
              <LogIn size={15} /> Connexion SSO
            </button>
          )}
        </div>
      </header>

      <main className="main-content">
        {tab === 'play' && (
          <>
            <div className="game-switcher">
              <button
                type="button"
                className={`game-switch-btn ${game === 'galaxia' ? 'active' : ''}`}
                onClick={() => {
                  setGame('galaxia');
                  if (!mode.startsWith('galaxia_')) setMode('galaxia_slow');
                }}
              >
                <Rocket size={16} />
                <span>
                  <strong>Galaxia Classic</strong>
                  <small>Retro Space Shooter 80s</small>
                </span>
              </button>
              <button
                type="button"
                className={`game-switch-btn ${game === 'mario' ? 'active' : ''}`}
                onClick={() => {
                  setGame('mario');
                  if (!mode.startsWith('mario_')) setMode('mario_classic');
                }}
              >
                <Gamepad2 size={16} />
                <span>
                  <strong>Super Mario Retro</strong>
                  <small>Plateforme 8-bit • 3 Mondes</small>
                </span>
              </button>
              <button
                type="button"
                className={`game-switch-btn ${game === 'subway' ? 'active' : ''}`}
                onClick={() => {
                  setGame('subway');
                  if (!mode.startsWith('subway_')) setMode('subway_classic');
                }}
              >
                <TrainFront size={16} />
                <span>
                  <strong>Subway Surfers</strong>
                  <small>3 Voies 3D • Endless Runner</small>
                </span>
              </button>
              <button
                type="button"
                className={`game-switch-btn ${game === 'farm' ? 'active' : ''}`}
                onClick={() => {
                  setGame('farm');
                  if (!mode.startsWith('farm_')) setMode('farm_classic');
                }}
              >
                <Tractor size={16} />
                <span>
                  <strong>Farm Frenzy</strong>
                  <small>Ferme & Gestion • Horizontal</small>
                </span>
              </button>
              <button
                type="button"
                className={`game-switch-btn ${game === 'warcraft' ? 'active' : ''}`}
                onClick={() => {
                  setGame('warcraft');
                  if (!mode.startsWith('warcraft_')) setMode('warcraft_skirmish');
                }}
              >
                <Swords size={16} />
                <span>
                  <strong>Warcraft RTS</strong>
                  <small>Stratégie • Alliance vs Horde</small>
                </span>
              </button>
              <button
                type="button"
                className={`game-switch-btn ${game === 'pulsestrike' ? 'active' : ''}`}
                onClick={() => {
                  setGame('pulsestrike');
                  if (
                    mode.startsWith('galaxia_') ||
                    mode.startsWith('mario_') ||
                    mode.startsWith('subway_') ||
                    mode.startsWith('farm_') ||
                    mode.startsWith('warcraft_')
                  ) {
                    setMode('sprint30');
                  }
                }}
              >
                <Crosshair size={16} />
                <span>
                  <strong>PulseStrike</strong>
                  <small>Cibles rapides & réflexes</small>
                </span>
              </button>
            </div>

            <div className="play-grid">
              {game === 'galaxia' ? (
                <GalaxiaArena
                  mode={mode}
                  onModeChange={setMode}
                  highScore={champion?.best_score ?? 0}
                  isAuthenticated={Boolean(user)}
                  onLoginClick={handleLoginClick}
                  onRunFinished={handleRunFinished}
                />
              ) : game === 'mario' ? (
                <MarioArena
                  mode={mode}
                  onModeChange={setMode}
                  highScore={champion?.best_score ?? 0}
                  isAuthenticated={Boolean(user)}
                  onLoginClick={handleLoginClick}
                  onRunFinished={handleRunFinished}
                />
              ) : game === 'subway' ? (
                <SubwayArena
                  mode={mode}
                  onModeChange={setMode}
                  highScore={champion?.best_score ?? 0}
                  isAuthenticated={Boolean(user)}
                  onLoginClick={handleLoginClick}
                  onRunFinished={handleRunFinished}
                />
              ) : game === 'farm' ? (
                <FarmFrenzyArena
                  mode={mode}
                  onModeChange={setMode}
                  highScore={champion?.best_score ?? 0}
                  isAuthenticated={Boolean(user)}
                  onLoginClick={handleLoginClick}
                  onRunFinished={handleRunFinished}
                />
              ) : game === 'warcraft' ? (
                <WarcraftArena
                  mode={mode}
                  onModeChange={setMode}
                  highScore={champion?.best_score ?? 0}
                  isAuthenticated={Boolean(user)}
                  onLoginClick={handleLoginClick}
                  onRunFinished={handleRunFinished}
                />
              ) : (
                <GameArena
                  mode={mode}
                  onModeChange={setMode}
                  isAuthenticated={Boolean(user)}
                  onLoginClick={handleLoginClick}
                  onRunFinished={handleRunFinished}
                />
              )}

            <aside className="side-panel">
              <div className="side-card">
                <div className="side-card-head">
                  <h3>
                    <Trophy size={16} className="icon-gold" /> Top 5 actuel
                  </h3>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setTab('leaderboard')}
                  >
                    Tout voir
                  </button>
                </div>

                {champion ? (
                  <div className="champ-banner">
                    <span className="champ-crown">👑</span>
                    <div>
                      <div className="champ-label">Champion en titre</div>
                      <div className="champ-name">{champion.display_name}</div>
                    </div>
                    <div className="champ-score mono">
                      {champion.best_score.toLocaleString('fr-FR')}
                    </div>
                  </div>
                ) : null}

                <div className="mini-lb">
                  {(leaderboard?.entries.slice(0, 5) ?? []).map((e) => (
                    <div
                      key={e.user_id}
                      className={`mini-lb-row ${e.is_current_user ? 'is-me' : ''}`}
                    >
                      <span className="mini-rank mono">#{e.rank}</span>
                      <span className="mini-name">
                        {e.display_name}
                        {e.is_current_user && <span className="me-tag">TOI</span>}
                      </span>
                      <span className="mini-score mono">
                        {e.best_score.toLocaleString('fr-FR')}
                      </span>
                    </div>
                  ))}
                  {(!leaderboard || leaderboard.entries.length === 0) && (
                    <div className="mini-empty">Aucun score pour le moment. À toi de jouer !</div>
                  )}
                </div>
              </div>

              {user && myStats && (
                <div className="side-card">
                  <div className="side-card-head">
                    <h3>Ton record</h3>
                    <span className="rank-pill">
                      {myStats.modes[mode]?.rank ? `#${myStats.modes[mode].rank}` : '—'}
                    </span>
                  </div>
                  <div className="side-best mono">
                    {(myStats.modes[mode]?.best_score ?? 0).toLocaleString('fr-FR')}
                    <small> pts</small>
                  </div>
                  <div className="side-meta">
                    <span>Précision : {(myStats.modes[mode]?.best_accuracy ?? 0).toFixed(1)}%</span>
                    <span>Parties : {myStats.modes[mode]?.games_count ?? 0}</span>
                  </div>
                </div>
              )}
            </aside>
          </div>
          </>
        )}

        {tab === 'leaderboard' && (
          <LeaderboardPanel
            mode={mode}
            onModeChange={setMode}
            data={leaderboard}
            loading={lbLoading}
            onRefresh={() => loadLeaderboard(mode)}
          />
        )}

        {tab === 'profile' && (
          <ProfilePanel stats={myStats} loading={statsLoading} onLogout={handleLogout} />
        )}
      </main>

      {showSandboxModal && (
        <div className="modal-backdrop" onClick={() => setShowSandboxModal(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSandboxSubmit}
          >
            <h3>Connexion Sandbox (Dev)</h3>
            <p className="modal-sub">
              Crée ou sélectionne un profil joueur local pour tester le classement multi-joueurs.
            </p>
            <label>
              Pseudo / Nom
              <input
                type="text"
                placeholder="ex: Oussama"
                value={sandboxName}
                onChange={(e) => setSandboxName(e.target.value)}
                required
              />
            </label>
            <label>
              Email
              <input
                type="email"
                placeholder="ex: oussama@oussamma.tn"
                value={sandboxEmail}
                onChange={(e) => setSandboxEmail(e.target.value)}
                required
              />
            </label>
            {authError && <p className="overlay-error">{authError}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setShowSandboxModal(false)}
              >
                Annuler
              </button>
              <button type="submit" className="btn-primary">
                Entrer dans l’arène
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
