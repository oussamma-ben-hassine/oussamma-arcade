use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::json;

use crate::{
    auth::{api_error, db_err, ApiResult, AuthUser, OptionalAuthUser, SuperAdmin},
    db::AppState,
    models::{is_valid_mode, LeaderboardEntry, ScoreRecord, SubmitScoreInput, VALID_MODES},
};

#[derive(Debug, Deserialize)]
pub struct LeaderboardQuery {
    pub mode: Option<String>,
    pub limit: Option<i64>,
}

pub async fn health_handler() -> ApiResult<serde_json::Value> {
    Ok(Json(json!({
        "status": "ok",
        "service": "oussamma-arcade",
        "time": Utc::now().to_rfc3339()
    })))
}

pub async fn leaderboard_handler(
    State(state): State<AppState>,
    auth: OptionalAuthUser,
    Query(q): Query<LeaderboardQuery>,
) -> ApiResult<serde_json::Value> {
    let mode = q
        .mode
        .unwrap_or_else(|| "sprint30".to_string())
        .trim()
        .to_lowercase();
    if !is_valid_mode(&mode) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Mode de jeu invalide."));
    }
    let limit = q.limit.unwrap_or(50).clamp(1, 100);
    let current_user_id = auth.user.map(|u| u.id).unwrap_or(-1);

    let conn = state
        .db
        .lock()
        .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock"))?;

    let mut stmt = conn
        .prepare(
            "SELECT
                u.id,
                u.display_name,
                u.avatar_url,
                s.score,
                s.hits,
                s.misses,
                s.max_combo,
                s.accuracy,
                s.avg_reaction_ms,
                s.created_at,
                (SELECT COUNT(*) FROM scores sc WHERE sc.user_id = u.id AND sc.mode = ?1) AS total_games
             FROM users u
             JOIN scores s ON s.id = (
                 SELECT s2.id FROM scores s2
                 WHERE s2.user_id = u.id AND s2.mode = ?1
                 ORDER BY s2.score DESC, s2.accuracy DESC, s2.created_at ASC
                 LIMIT 1
             )
             ORDER BY s.score DESC, s.accuracy DESC, s.created_at ASC
             LIMIT ?2",
        )
        .map_err(db_err)?;

    let rows = stmt
        .query_map(params![mode, limit], |r| {
            let user_id: i64 = r.get(0)?;
            Ok(LeaderboardEntry {
                rank: 0,
                user_id,
                display_name: r.get(1)?,
                avatar_url: r.get(2)?,
                mode: mode.clone(),
                best_score: r.get(3)?,
                hits: r.get(4)?,
                misses: r.get(5)?,
                max_combo: r.get(6)?,
                accuracy: r.get(7)?,
                avg_reaction_ms: r.get(8)?,
                achieved_at: r.get(9)?,
                total_games: r.get(10)?,
                is_current_user: user_id == current_user_id,
            })
        })
        .map_err(db_err)?;

    let mut entries = Vec::new();
    for (idx, row) in rows.enumerate() {
        let mut entry = row.map_err(db_err)?;
        entry.rank = (idx + 1) as i64;
        entries.push(entry);
    }

    let total_players: i64 = conn
        .query_row(
            "SELECT COUNT(DISTINCT user_id) FROM scores WHERE mode = ?1",
            params![mode],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let total_games: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM scores WHERE mode = ?1",
            params![mode],
            |r| r.get(0),
        )
        .unwrap_or(0);

    Ok(Json(json!({
        "mode": mode,
        "total_players": total_players,
        "total_games": total_games,
        "entries": entries
    })))
}

pub async fn my_stats_handler(
    State(state): State<AppState>,
    auth: AuthUser,
) -> ApiResult<serde_json::Value> {
    let conn = state
        .db
        .lock()
        .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock"))?;

    let mut mode_stats = serde_json::Map::new();
    for mode in VALID_MODES {
        let best: Option<(i64, f64, i64, i64)> = conn
            .query_row(
                "SELECT score, accuracy, max_combo, avg_reaction_ms
                 FROM scores WHERE user_id = ?1 AND mode = ?2
                 ORDER BY score DESC, accuracy DESC, created_at ASC LIMIT 1",
                params![auth.user.id, mode],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(db_err)?;

        let games_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM scores WHERE user_id = ?1 AND mode = ?2",
                params![auth.user.id, mode],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let rank: Option<i64> = if let Some((best_score, _, _, _)) = best {
            let better_players: i64 = conn
                .query_row(
                    "SELECT COUNT(DISTINCT user_id) FROM scores WHERE mode = ?1 AND score > ?2",
                    params![mode, best_score],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            Some(better_players + 1)
        } else {
            None
        };

        mode_stats.insert(
            mode.to_string(),
            json!({
                "best_score": best.map(|b| b.0).unwrap_or(0),
                "best_accuracy": best.map(|b| b.1).unwrap_or(0.0),
                "best_combo": best.map(|b| b.2).unwrap_or(0),
                "avg_reaction_ms": best.map(|b| b.3).unwrap_or(0),
                "games_count": games_count,
                "rank": rank
            }),
        );
    }

    let mut stmt = conn
        .prepare(
            "SELECT id, mode, score, hits, misses, max_combo, accuracy, avg_reaction_ms, duration_ms, created_at
             FROM scores WHERE user_id = ?1
             ORDER BY created_at DESC
             LIMIT 20",
        )
        .map_err(db_err)?;

    let history: Vec<ScoreRecord> = stmt
        .query_map(params![auth.user.id], |r| {
            Ok(ScoreRecord {
                id: r.get(0)?,
                mode: r.get(1)?,
                score: r.get(2)?,
                hits: r.get(3)?,
                misses: r.get(4)?,
                max_combo: r.get(5)?,
                accuracy: r.get(6)?,
                avg_reaction_ms: r.get(7)?,
                duration_ms: r.get(8)?,
                created_at: r.get(9)?,
            })
        })
        .map_err(db_err)?
        .filter_map(Result::ok)
        .collect();

    Ok(Json(json!({
        "user": auth.user,
        "modes": mode_stats,
        "history": history
    })))
}

pub async fn submit_score_handler(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(input): Json<SubmitScoreInput>,
) -> ApiResult<serde_json::Value> {
    let mode = input.mode.trim().to_lowercase();
    if !is_valid_mode(&mode) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Mode de jeu invalide."));
    }
    if input.score < 0 || input.hits < 0 || input.misses < 0 || input.max_combo < 0 {
        return Err(api_error(StatusCode::BAD_REQUEST, "Valeurs de score invalides."));
    }
    // Basic anti-cheat sanity caps
    let max_reasonable_hits = match mode.as_str() {
        "sprint30" => 240,
        "classic60" => 480,
        "galaxia_slow"
        | "galaxia_fast"
        | "mario_classic"
        | "mario_speedrun"
        | "subway_classic"
        | "subway_turbo"
        | "farm_classic"
        | "farm_rush"
        | "warcraft_skirmish"
        | "warcraft_survival" => 20_000,
        _ => 1200,
    };
    let max_pts_per_hit = match mode.as_str() {
        "galaxia_slow" | "galaxia_fast" => 2_000,
        "mario_classic"
        | "mario_speedrun"
        | "subway_classic"
        | "subway_turbo"
        | "farm_classic"
        | "farm_rush"
        | "warcraft_skirmish"
        | "warcraft_survival" => 10_000,
        _ => 5_000,
    };
    if input.hits > max_reasonable_hits || input.score > (input.hits.max(1) * max_pts_per_hit) {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "Score rejeté par la vérification anti-triche.",
        ));
    }

    let total_clicks = input.hits + input.misses;
    let accuracy = if total_clicks > 0 {
        ((input.hits as f64 / total_clicks as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };
    let avg_reaction = input.avg_reaction_ms.clamp(0, 10_000);
    let duration_ms = input.duration_ms.clamp(0, 3_600_000);
    let now = Utc::now().to_rfc3339();

    let conn = state
        .db
        .lock()
        .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock"))?;

    let prev_best: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(score), -1) FROM scores WHERE user_id = ?1 AND mode = ?2",
            params![auth.user.id, mode],
            |r| r.get(0),
        )
        .unwrap_or(-1);

    let prev_global_best: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(score), -1) FROM scores WHERE mode = ?1",
            params![mode],
            |r| r.get(0),
        )
        .unwrap_or(-1);

    conn.execute(
        "INSERT INTO scores (user_id, mode, score, hits, misses, max_combo, accuracy, avg_reaction_ms, duration_ms, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            auth.user.id,
            mode,
            input.score,
            input.hits,
            input.misses,
            input.max_combo,
            accuracy,
            avg_reaction,
            duration_ms,
            now
        ],
    )
    .map_err(db_err)?;
    let id = conn.last_insert_rowid();

    let better_players: i64 = conn
        .query_row(
            "SELECT COUNT(DISTINCT user_id) FROM scores WHERE mode = ?1 AND score > ?2",
            params![mode, input.score],
            |r| r.get(0),
        )
        .unwrap_or(0);

    Ok(Json(json!({
        "saved": {
            "id": id,
            "mode": mode,
            "score": input.score,
            "hits": input.hits,
            "misses": input.misses,
            "max_combo": input.max_combo,
            "accuracy": accuracy,
            "avg_reaction_ms": avg_reaction,
            "duration_ms": duration_ms,
            "created_at": now
        },
        "is_personal_best": input.score > prev_best,
        "is_new_champion": input.score > prev_global_best && input.score > 0,
        "rank": better_players + 1
    })))
}

pub async fn admin_overview_handler(
    State(state): State<AppState>,
    _admin: SuperAdmin,
) -> ApiResult<serde_json::Value> {
    let conn = state
        .db
        .lock()
        .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock"))?;
    let total_users: i64 = conn
        .query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
        .unwrap_or(0);
    let total_scores: i64 = conn
        .query_row("SELECT COUNT(*) FROM scores", [], |r| r.get(0))
        .unwrap_or(0);
    Ok(Json(json!({
        "total_users": total_users,
        "total_scores": total_scores
    })))
}

pub async fn admin_delete_score_handler(
    State(state): State<AppState>,
    _admin: SuperAdmin,
    Path(score_id): Path<i64>,
) -> ApiResult<serde_json::Value> {
    let conn = state
        .db
        .lock()
        .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock"))?;
    let deleted = conn
        .execute("DELETE FROM scores WHERE id = ?1", params![score_id])
        .map_err(db_err)?;
    Ok(Json(json!({ "deleted": deleted > 0 })))
}
