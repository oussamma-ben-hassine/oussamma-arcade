export type GameId = 'pulsestrike' | 'galaxia' | 'mario' | 'subway' | 'farm' | 'warcraft';

export type GameMode =
  | 'sprint30'
  | 'classic60'
  | 'survival'
  | 'galaxia_slow'
  | 'galaxia_fast'
  | 'mario_classic'
  | 'mario_speedrun'
  | 'subway_classic'
  | 'subway_turbo'
  | 'farm_classic'
  | 'farm_rush'
  | 'warcraft_skirmish'
  | 'warcraft_survival';

export interface ModeConfig {
  id: GameMode;
  game: GameId;
  label: string;
  shortLabel: string;
  description: string;
  durationSec: number | null;
  lives: number | null;
}

export const GAME_MODES: ModeConfig[] = [
  {
    id: 'sprint30',
    game: 'pulsestrike',
    label: 'Sprint 30s',
    shortLabel: '30s',
    description: 'Vitesse max, 30 secondes pour tout exploser.',
    durationSec: 30,
    lives: null,
  },
  {
    id: 'classic60',
    game: 'pulsestrike',
    label: 'Classique 60s',
    shortLabel: '60s',
    description: '60s avec cibles bonus dorées et bombes à éviter.',
    durationSec: 60,
    lives: null,
  },
  {
    id: 'survival',
    game: 'pulsestrike',
    label: 'Survie',
    shortLabel: '∞',
    description: '3 vies, difficulté croissante. Combien tiendras-tu ?',
    durationSec: null,
    lives: 3,
  },
  {
    id: 'galaxia_slow',
    game: 'galaxia',
    label: 'Galaxia · Normal',
    shortLabel: 'SLOW',
    description: 'Arcade rétro années 80 : 3 vies, vagues d’aliens et piqués classiques.',
    durationSec: null,
    lives: 3,
  },
  {
    id: 'galaxia_fast',
    game: 'galaxia',
    label: 'Galaxia · Turbo',
    shortLabel: 'FAST',
    description: 'Rythme arcade rapide : piqués plus agressifs et tirs accélérés.',
    durationSec: null,
    lives: 3,
  },
  {
    id: 'mario_classic',
    game: 'mario',
    label: 'Mario · Classique',
    shortLabel: '1-1',
    description: '3 mondes rétro 8-bit, champignons, Goombas, Koopas et drapeau.',
    durationSec: null,
    lives: 3,
  },
  {
    id: 'mario_speedrun',
    game: 'mario',
    label: 'Mario · Chrono',
    shortLabel: 'TURBO',
    description: 'Course contre la montre : physique accélérée et bonus de temps.',
    durationSec: null,
    lives: 3,
  },
  {
    id: 'subway_classic',
    game: 'subway',
    label: 'Subway · Classique',
    shortLabel: 'SURF',
    description: '3 voies 3D : trains, hoverboards, aimant, jetpack et pièces.',
    durationSec: null,
    lives: 1,
  },
  {
    id: 'subway_turbo',
    game: 'subway',
    label: 'Subway · Turbo',
    shortLabel: 'MAX',
    description: 'Départ haute vitesse, trafic dense et multiplicateur accéléré.',
    durationSec: null,
    lives: 1,
  },
  {
    id: 'farm_classic',
    game: 'farm',
    label: 'Farm Frenzy · Campagne',
    shortLabel: '5 NIV',
    description: '5 niveaux de ferme : poules, moutons, vaches, ours et usines.',
    durationSec: null,
    lives: null,
  },
  {
    id: 'farm_rush',
    game: 'farm',
    label: 'Farm Frenzy · Rush 3m',
    shortLabel: '3m',
    description: '3 minutes pour bâtir la ferme la plus rentable possible !',
    durationSec: 180,
    lives: null,
  },
  {
    id: 'warcraft_skirmish',
    game: 'warcraft',
    label: 'Warcraft · Escarmouche',
    shortLabel: 'RTS',
    description: 'Récolte Or & Bois, recrute ton armée + Paladin et détruis la base Orc !',
    durationSec: null,
    lives: null,
  },
  {
    id: 'warcraft_survival',
    game: 'warcraft',
    label: 'Warcraft · Siège Orc',
    shortLabel: 'VAGUES',
    description: 'Résiste aux vagues infinies de Grunts et Chefs de guerre Orcs.',
    durationSec: null,
    lives: null,
  },
];

export interface User {
  id: number;
  email: string;
  display_name: string;
  avatar_url: string;
  sso_provider: string;
  is_superadmin: boolean;
  created_at: string;
}

export interface AuthProviders {
  sso_enabled: boolean;
  sso_login_url: string;
  sandbox_enabled: boolean;
  redirect_uri: string;
}

export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  display_name: string;
  avatar_url: string;
  mode: GameMode;
  best_score: number;
  hits: number;
  misses: number;
  max_combo: number;
  accuracy: number;
  avg_reaction_ms: number;
  total_games: number;
  achieved_at: string;
  is_current_user: boolean;
}

export interface LeaderboardResponse {
  mode: GameMode;
  total_players: number;
  total_games: number;
  entries: LeaderboardEntry[];
}

export interface ModeStat {
  best_score: number;
  best_accuracy: number;
  best_combo: number;
  avg_reaction_ms: number;
  games_count: number;
  rank: number | null;
}

export interface ScoreRecord {
  id: number;
  mode: GameMode;
  score: number;
  hits: number;
  misses: number;
  max_combo: number;
  accuracy: number;
  avg_reaction_ms: number;
  duration_ms: number;
  created_at: string;
}

export interface MyStatsResponse {
  user: User;
  modes: Record<GameMode, ModeStat>;
  history: ScoreRecord[];
}

export interface FinishedRun {
  mode: GameMode;
  score: number;
  hits: number;
  misses: number;
  max_combo: number;
  avg_reaction_ms: number;
  duration_ms: number;
}

export interface SubmitScoreResponse {
  saved: ScoreRecord;
  is_personal_best: boolean;
  is_new_champion: boolean;
  rank: number;
}
