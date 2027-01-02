use serde::{Deserialize, Serialize};

pub const VALID_MODES: [&str; 13] = [
    "sprint30",
    "classic60",
    "survival",
    "galaxia_slow",
    "galaxia_fast",
    "mario_classic",
    "mario_speedrun",
    "subway_classic",
    "subway_turbo",
    "farm_classic",
    "farm_rush",
    "warcraft_skirmish",
    "warcraft_survival",
];

pub fn is_valid_mode(mode: &str) -> bool {
    VALID_MODES.contains(&mode)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: i64,
    pub email: String,
    pub display_name: String,
    pub avatar_url: String,
    pub sso_provider: String,
    pub sso_sub: String,
    pub is_superadmin: bool,
    pub created_at: String,
}

#[derive(Debug, Clone)]
pub struct SsoProvider {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub issuer_url: String,
    pub authorize_url: String,
    pub token_url: String,
    pub userinfo_url: String,
    pub client_id: String,
    pub client_secret: String,
    pub scopes: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct LeaderboardEntry {
    pub rank: i64,
    pub user_id: i64,
    pub display_name: String,
    pub avatar_url: String,
    pub mode: String,
    pub best_score: i64,
    pub hits: i64,
    pub misses: i64,
    pub max_combo: i64,
    pub accuracy: f64,
    pub avg_reaction_ms: i64,
    pub total_games: i64,
    pub achieved_at: String,
    pub is_current_user: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScoreRecord {
    pub id: i64,
    pub mode: String,
    pub score: i64,
    pub hits: i64,
    pub misses: i64,
    pub max_combo: i64,
    pub accuracy: f64,
    pub avg_reaction_ms: i64,
    pub duration_ms: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SubmitScoreInput {
    pub mode: String,
    pub score: i64,
    pub hits: i64,
    pub misses: i64,
    pub max_combo: i64,
    pub avg_reaction_ms: i64,
    pub duration_ms: i64,
}
