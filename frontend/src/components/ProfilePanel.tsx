import { History, LogOut, Trophy } from 'lucide-react';
import { GAME_MODES, type MyStatsResponse } from '../types';

interface ProfilePanelProps {
  stats: MyStatsResponse | null;
  loading: boolean;
  onLogout: () => void;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function ProfilePanel({ stats, loading, onLogout }: ProfilePanelProps) {
  if (loading && !stats) {
    return (
      <div className="panel">
        <div className="empty-state">Chargement de tes statistiques…</div>
      </div>
    );
  }
  if (!stats) {
    return (
      <div className="panel">
        <div className="empty-state">Connecte-toi avec oussamma.tn pour voir ton profil.</div>
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">{stats.user.display_name}</h2>
          <p className="panel-sub">{stats.user.email}</p>
        </div>
        <button type="button" className="btn-ghost danger" onClick={onLogout}>
          <LogOut size={15} /> Déconnexion
        </button>
      </div>

      <div className="stats-grid">
        {GAME_MODES.map((m) => {
          const s = stats.modes[m.id];
          return (
            <div key={m.id} className="stat-card">
              <div className="stat-card-head">
                <span className="stat-mode">{m.label}</span>
                {s?.rank ? (
                  <span className="rank-pill">
                    <Trophy size={12} /> #{s.rank}
                  </span>
                ) : (
                  <span className="rank-pill muted">Non classé</span>
                )}
              </div>
              <div className="stat-big mono">
                {(s?.best_score ?? 0).toLocaleString('fr-FR')} <small>pts</small>
              </div>
              <div className="stat-row">
                <span>Précision : <strong>{(s?.best_accuracy ?? 0).toFixed(1)}%</strong></span>
                <span>Parties : <strong>{s?.games_count ?? 0}</strong></span>
              </div>
            </div>
          );
        })}
      </div>

      <h3 className="section-heading">
        <History size={16} /> Dernières parties
      </h3>

      {stats.history.length === 0 ? (
        <div className="empty-state">Aucune partie enregistrée pour le moment.</div>
      ) : (
        <div className="table-wrap">
          <table className="lb-table">
            <thead>
              <tr>
                <th>Mode</th>
                <th className="num">Score</th>
                <th className="num">Précision</th>
                <th className="num hide-sm">Combo</th>
                <th className="num hide-sm">Réflexe</th>
                <th className="num">Date</th>
              </tr>
            </thead>
            <tbody>
              {stats.history.map((h) => {
                const label = GAME_MODES.find((m) => m.id === h.mode)?.label ?? h.mode;
                return (
                  <tr key={h.id}>
                    <td>{label}</td>
                    <td className="num mono score-cell">{h.score.toLocaleString('fr-FR')}</td>
                    <td className="num mono">{h.accuracy.toFixed(1)}%</td>
                    <td className="num mono hide-sm">{h.max_combo}</td>
                    <td className="num mono hide-sm">
                      {h.avg_reaction_ms > 0 ? `${h.avg_reaction_ms}ms` : '—'}
                    </td>
                    <td className="num muted">{formatDate(h.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
