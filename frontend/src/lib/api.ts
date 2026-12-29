import type {
  AuthProviders,
  FinishedRun,
  GameMode,
  LeaderboardResponse,
  MyStatsResponse,
  SubmitScoreResponse,
  User,
} from '../types';

const TOKEN_KEY = 'oussamma_arcade_token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function captureTokenFromHash(): string | null {
  const hash = window.location.hash;
  if (hash && hash.includes('token=')) {
    const raw = hash.slice(1);
    const params = new URLSearchParams(raw);
    const token = params.get('token');
    if (token) {
      setToken(token);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      return token;
    }
  }
  return getToken();
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string>),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Erreur serveur (${res.status})`);
  }
  return data as T;
}

export function fetchProviders(): Promise<AuthProviders> {
  return apiFetch<AuthProviders>('/api/auth/providers');
}

export function fetchMe(): Promise<{ user: User }> {
  return apiFetch<{ user: User }>('/api/auth/me');
}

export function devLogin(email?: string, name?: string): Promise<{ token: string; user: User }> {
  return apiFetch<{ token: string; user: User }>('/api/auth/dev-login', {
    method: 'POST',
    body: JSON.stringify({ email, name }),
  });
}

export function fetchLeaderboard(mode: GameMode, limit = 50): Promise<LeaderboardResponse> {
  return apiFetch<LeaderboardResponse>(`/api/leaderboard?mode=${encodeURIComponent(mode)}&limit=${limit}`);
}

export function fetchMyStats(): Promise<MyStatsResponse> {
  return apiFetch<MyStatsResponse>('/api/leaderboard/me');
}

export function submitScore(run: FinishedRun): Promise<SubmitScoreResponse> {
  return apiFetch<SubmitScoreResponse>('/api/scores', {
    method: 'POST',
    body: JSON.stringify(run),
  });
}
