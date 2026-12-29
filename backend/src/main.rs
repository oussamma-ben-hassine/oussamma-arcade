mod auth;
mod db;
mod game;
mod models;

use std::{
    net::SocketAddr,
    sync::{Arc, Mutex},
};

use axum::{
    routing::{delete, get, post},
    Router,
};
use tower_http::{
    compression::CompressionLayer,
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

use crate::db::{init_db, AppState};

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "oussamma_arcade=info,tower_http=info".into()),
        )
        .init();

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8101);
    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "./data/arcade.db".into());
    let frontend_dist = std::env::var("FRONTEND_DIST").unwrap_or_else(|_| "./frontend_dist".into());
    let public_base_url = std::env::var("PUBLIC_BASE_URL")
        .unwrap_or_else(|_| format!("http://127.0.0.1:{port}"));
    let oussamma_base_url =
        std::env::var("OUSSAMMA_BASE_URL").unwrap_or_else(|_| "https://oussamma.tn".into());
    let superadmin_email =
        std::env::var("SUPERADMIN_EMAIL").unwrap_or_else(|_| "oussama@oussamma.tn".into());
    let allow_dev_sandbox = std::env::var("ALLOW_DEV_SANDBOX")
        .map(|v| matches!(v.to_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false);
    let jwt_secret = std::env::var("JWT_SECRET")
        .unwrap_or_else(|_| "change-me-oussamma-arcade-jwt-secret-min-32-chars".into());

    let conn = init_db(&db_path, &oussamma_base_url).expect("Failed to initialize SQLite database");

    let state = AppState {
        db: Arc::new(Mutex::new(conn)),
        jwt_secret,
        public_base_url: public_base_url.clone(),
        oussamma_base_url,
        superadmin_email,
        allow_dev_sandbox,
        http_client: reqwest::Client::new(),
    };

    let spa_index = format!("{}/index.html", frontend_dist.trim_end_matches('/'));
    let static_service = ServeDir::new(&frontend_dist).not_found_service(ServeFile::new(spa_index));

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/api/health", get(game::health_handler))
        .route("/api/auth/providers", get(auth::providers_handler))
        .route("/api/auth/me", get(auth::me_handler))
        .route("/api/auth/dev-login", post(auth::dev_login_handler))
        .route("/api/auth/sso/{slug}/start", get(auth::sso_start_handler))
        .route(
            "/api/auth/sso/{slug}/callback",
            get(auth::sso_callback_handler),
        )
        .route("/callback", get(auth::sso_callback_oussamma_handler))
        .route("/api/leaderboard", get(game::leaderboard_handler))
        .route("/api/leaderboard/me", get(game::my_stats_handler))
        .route("/api/scores", post(game::submit_score_handler))
        .route("/api/admin/overview", get(game::admin_overview_handler))
        .route(
            "/api/admin/scores/{id}",
            delete(game::admin_delete_score_handler),
        )
        .fallback_service(static_service)
        .layer(CompressionLayer::new())
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(
        "oussamma-arcade running on http://{} (public: {}, sandbox: {})",
        addr,
        public_base_url,
        allow_dev_sandbox
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind port");
    axum::serve(listener, app).await.expect("Server error");
}
