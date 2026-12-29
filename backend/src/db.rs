use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};

use crate::models::User;

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<Mutex<Connection>>,
    pub jwt_secret: String,
    pub public_base_url: String,
    pub oussamma_base_url: String,
    pub superadmin_email: String,
    pub allow_dev_sandbox: bool,
    pub http_client: reqwest::Client,
}

pub fn init_db(path: &str, oussamma_base_url: &str) -> Result<Connection, String> {
    if let Some(parent) = std::path::Path::new(path).parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("create data dir: {e}"))?;
        }
    }
    let conn = Connection::open(path).map_err(|e| format!("open db: {e}"))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;

         CREATE TABLE IF NOT EXISTS users (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             email TEXT NOT NULL UNIQUE,
             display_name TEXT NOT NULL DEFAULT '',
             avatar_url TEXT NOT NULL DEFAULT '',
             sso_provider TEXT NOT NULL DEFAULT 'oussamma',
             sso_sub TEXT NOT NULL DEFAULT '',
             is_superadmin INTEGER NOT NULL DEFAULT 0,
             created_at TEXT NOT NULL,
             updated_at TEXT NOT NULL
         );

         CREATE TABLE IF NOT EXISTS sso_providers (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             slug TEXT NOT NULL UNIQUE,
             name TEXT NOT NULL,
             issuer_url TEXT NOT NULL DEFAULT '',
             authorize_url TEXT NOT NULL DEFAULT '',
             token_url TEXT NOT NULL DEFAULT '',
             userinfo_url TEXT NOT NULL DEFAULT '',
             client_id TEXT NOT NULL DEFAULT '',
             client_secret TEXT NOT NULL DEFAULT '',
             scopes TEXT NOT NULL DEFAULT 'openid email profile',
             is_active INTEGER NOT NULL DEFAULT 1,
             created_at TEXT NOT NULL
         );

         CREATE TABLE IF NOT EXISTS sso_states (
             state TEXT PRIMARY KEY,
             provider_slug TEXT NOT NULL,
             code_verifier TEXT NOT NULL,
             redirect_uri TEXT NOT NULL,
             created_at INTEGER NOT NULL
         );

         CREATE TABLE IF NOT EXISTS scores (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             user_id INTEGER NOT NULL,
             mode TEXT NOT NULL,
             score INTEGER NOT NULL,
             hits INTEGER NOT NULL DEFAULT 0,
             misses INTEGER NOT NULL DEFAULT 0,
             max_combo INTEGER NOT NULL DEFAULT 0,
             accuracy REAL NOT NULL DEFAULT 0,
             avg_reaction_ms INTEGER NOT NULL DEFAULT 0,
             duration_ms INTEGER NOT NULL DEFAULT 0,
             created_at TEXT NOT NULL,
             FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
         );

         CREATE INDEX IF NOT EXISTS idx_scores_mode_score ON scores(mode, score DESC);
         CREATE INDEX IF NOT EXISTS idx_scores_user_mode ON scores(user_id, mode, score DESC);",
    )
    .map_err(|e| format!("init schema: {e}"))?;

    seed_oussamma_sso(&conn, oussamma_base_url)?;
    Ok(conn)
}

fn seed_oussamma_sso(conn: &Connection, oussamma_base_url: &str) -> Result<(), String> {
    let base = oussamma_base_url.trim_end_matches('/');
    let env_cid = std::env::var("OUSSAMMA_SSO_CLIENT_ID").unwrap_or_default();
    let env_csec = std::env::var("OUSSAMMA_SSO_CLIENT_SECRET").unwrap_or_default();
    let now = Utc::now().to_rfc3339();

    let exists: Option<i64> = conn
        .query_row(
            "SELECT id FROM sso_providers WHERE slug = 'oussamma'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if exists.is_none() {
        conn.execute(
            "INSERT INTO sso_providers (slug, name, issuer_url, authorize_url, token_url, userinfo_url, client_id, client_secret, scopes, is_active, created_at)
             VALUES ('oussamma', 'oussamma.tn SSO', ?1, '', '', '', ?2, ?3, 'openid email profile', 1, ?4)",
            params![base, env_cid.trim(), env_csec.trim(), now],
        )
        .map_err(|e| e.to_string())?;
    } else if !env_cid.trim().is_empty() {
        conn.execute(
            "UPDATE sso_providers SET issuer_url = ?1, client_id = ?2, client_secret = ?3, is_active = 1 WHERE slug = 'oussamma'",
            params![base, env_cid.trim(), env_csec.trim()],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn load_user_by_id(conn: &Connection, user_id: i64) -> Result<Option<User>, String> {
    conn.query_row(
        "SELECT id, email, display_name, avatar_url, sso_provider, sso_sub, is_superadmin, created_at
         FROM users WHERE id = ?1",
        params![user_id],
        |r| {
            Ok(User {
                id: r.get(0)?,
                email: r.get(1)?,
                display_name: r.get(2)?,
                avatar_url: r.get(3)?,
                sso_provider: r.get(4)?,
                sso_sub: r.get(5)?,
                is_superadmin: r.get::<_, i64>(6)? != 0,
                created_at: r.get(7)?,
            })
        },
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn upsert_sso_user(
    conn: &Connection,
    email: &str,
    name: &str,
    avatar_url: &str,
    provider: &str,
    sub: &str,
    is_superadmin: bool,
) -> Result<User, String> {
    let clean_email = email.trim().to_lowercase();
    let fallback_name = clean_email
        .split('@')
        .next()
        .unwrap_or("Joueur")
        .to_string();
    let clean_name = if name.trim().is_empty() {
        fallback_name
    } else {
        name.trim().to_string()
    };
    let now = Utc::now().to_rfc3339();

    let existing_id: Option<i64> = conn
        .query_row(
            "SELECT id FROM users WHERE email = ?1",
            params![clean_email],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let user_id = if let Some(id) = existing_id {
        conn.execute(
            "UPDATE users SET display_name = ?1, avatar_url = CASE WHEN ?2 != '' THEN ?2 ELSE avatar_url END,
                              sso_provider = ?3, sso_sub = CASE WHEN ?4 != '' THEN ?4 ELSE sso_sub END,
                              is_superadmin = CASE WHEN ?5 = 1 THEN 1 ELSE is_superadmin END,
                              updated_at = ?6
             WHERE id = ?7",
            params![
                clean_name,
                avatar_url.trim(),
                provider,
                sub.trim(),
                if is_superadmin { 1 } else { 0 },
                now,
                id
            ],
        )
        .map_err(|e| e.to_string())?;
        id
    } else {
        conn.execute(
            "INSERT INTO users (email, display_name, avatar_url, sso_provider, sso_sub, is_superadmin, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                clean_email,
                clean_name,
                avatar_url.trim(),
                provider,
                sub.trim(),
                if is_superadmin { 1 } else { 0 },
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.last_insert_rowid()
    };

    load_user_by_id(conn, user_id)?
        .ok_or_else(|| "Impossible de recharger l'utilisateur.".to_string())
}
