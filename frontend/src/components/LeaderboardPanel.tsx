import { Award, Crown, RefreshCw, Users } from 'lucide-react';
import { GAME_MODES, type GameMode, type LeaderboardResponse } from '../types';

interface LeaderboardPanelProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  data: LeaderboardResponse | null;
  loading: boolean;
  onRefresh: () => void;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return (name.slice(0, 2) || '?').toUpperCase();
}

export default function LeaderboardPanel({
  mode,
  onModeChange,
  data,
  loading,
  onRefresh,
}: LeaderboardPanelProps) {
  const entries = data?.entries ?? [];
  const top3 = entries.slice(0, 3);

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <Crown size={20} className="icon-gold" /> Classement général
          </h2>
          <p className="panel-sub">
            {data ? (
              <>
                <Users size={13} /> {data.total_players} joueur{data.total_players > 1 ? 's' : ''} •{' '}
                {data.total_games} partie{data.total_games > 1 ? 's' : ''} jouée{data.total_games > 1 ? 's' : ''}
              </>
            ) : (
              'Meilleur score par joueur SSO oussamma.tn'
            )}
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} /> Actualiser
        </button>
      </div>

      <div className="mode-bar">
        {GAME_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`mode-pill ${mode === m.id ? 'active' : ''}`}
            onClick={() => onModeChange(m.id)}
          >
            <span className="mode-pill-title">{m.label}</span>
            <span className="mode-pill-badge">{m.shortLabel}</span>
          </button>
        ))}
      </div>

      {top3.length > 0 && (
        <div className="podium">
          {[top3[1], top3[0], top3[2]].map((entry, slot) => {
            if (!entry) return <div key={slot} className="podium-empty" />;
            const medalClass =
              entry.rank === 1 ? 'podium-1' : entry.rank === 2 ? 'podium-2' : 'podium-3';
            return (
              <div key={entry.user_id} className={`podium-card ${medalClass} ${entry.is_current_user ? 'is-me' : ''}`}>
                <div className="podium-rank">#{entry.rank}</div>
                <div className="avatar lg">
                  {entry.avatar_url ? (
                    <img src={entry.avatar_url} alt={entry.display_name} />
                  ) : (
                    initials(entry.display_name)
                  )}
                </div>
                <div className="podium-name">
                  {entry.display_name}
                  {entry.is_current_user && <span className="me-tag">TOI</span>}
                </div>
                <div className="podium-score mono">
                  {entry.best_score.toLocaleString('fr-FR')}
                  <small> pts</small>
                </div>
                <div className="podium-meta">
                  {entry.accuracy.toFixed(0)}% • x{entry.max_combo} combo
                </div>
              </div>
            );
          })}
        </div>
      )}

      {entries.length === 0 ? (
        <div className="empty-state">
          <Award size={36} />
          <p>Aucun score enregistré sur ce mode pour l’instant.</p>
          <span>Sois le premier à décrocher la 1re place !</span>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="lb-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Joueur</th>
                <th className="num">Meilleur score</th>
                <th className="num hide-sm">Précision</th>
                <th className="num hide-sm">Combo max</th>
                <th className="num hide-sm">Réflexe</th>
                <th className="num">Parties</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.user_id} className={entry.is_current_user ? 'row-me' : ''}>
                  <td className="mono rank-cell">
                    {entry.rank === 1 ? '🥇' : entry.rank === 2 ? '🥈' : entry.rank === 3 ? '🥉' : `#${entry.rank}`}
                  </td>
                  <td>
                    <div className="player-cell">
                      <div className="avatar sm">
                        {entry.avatar_url ? (
                          <img src={entry.avatar_url} alt={entry.display_name} />
                        ) : (
                          initials(entry.display_name)
                        )}
                      </div>
                      <span className="player-name">{entry.display_name}</span>
                      {entry.is_current_user && <span className="me-tag">TOI</span>}
                    </div>
                  </td>
                  <td className="num mono score-cell">
                    {entry.best_score.toLocaleString('fr-FR')}
                  </td>
                  <td className="num mono hide-sm">{entry.accuracy.toFixed(1)}%</td>
                  <td className="num mono hide-sm">{entry.max_combo}</td>
                  <td className="num mono hide-sm">
                    {entry.avg_reaction_ms > 0 ? `${entry.avg_reaction_ms}ms` : '—'}
                  </td>
                  <td className="num mono muted">{entry.total_games}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
