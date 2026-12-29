use axum::{
    extract::{FromRequestParts, Path, Query, State},
    http::{header, request::Parts, StatusCode},
    response::{Html, IntoResponse, Redirect, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use rand_core::{OsRng, RngCore};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::{
    db::{load_user_by_id, upsert_sso_user, AppState},
    models::{SsoProvider, User},
};

pub type ApiError = (StatusCode, Json<serde_json::Value>);
pub type ApiResult<T> = Result<Json<T>, ApiError>;

pub fn api_error(status: StatusCode, message: impl Into<String>) -> ApiError {
    (status, Json(json!({ "error": message.into() })))
}

pub fn db_err(e: impl std::fmt::Display) -> ApiError {
    api_error(
        StatusCode::INTERNAL_SERVER_ERROR,
        format!("Erreur base de données : {e}"),
    )
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SessionClaims {
    pub sub: i64,
    pub email: String,
    pub exp: usize,
    pub iat: usize,
}

pub fn create_session_jwt(user_id: i64, email: &str, secret: &str) -> Result<String, String> {
    let now = Utc::now();
    let exp = (now + Duration::days(30)).timestamp() as usize;
    let claims = SessionClaims {
        sub: user_id,
        email: email.to_string(),
        exp,
        iat: now.timestamp() as usize,
    };
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| e.to_string())
}

pub struct AuthUser {
    pub user: User,
}

pub struct OptionalAuthUser {
    pub user: Option<User>,
}

pub struct SuperAdmin {
    pub user: User,
}

fn extract_bearer_token(parts: &Parts) -> Option<String> {
    parts
        .headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn resolve_user_from_token(state: &AppState, token: &str) -> Result<User, ApiError> {
    let decoded = decode::<SessionClaims>(
        token,
        &DecodingKey::from_secret(state.jwt_secret.as_bytes()),
        &Validation::default(),
    )
    .map_err(|_| api_error(StatusCode::UNAUTHORIZED, "Session expirée ou invalide."))?;

    let conn = state
        .db
        .lock()
        .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock error"))?;

    load_user_by_id(&conn, decoded.claims.sub)
        .map_err(db_err)?
        .ok_or_else(|| api_error(StatusCode::UNAUTHORIZED, "Utilisateur introuvable."))
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer_token(parts).ok_or_else(|| {
            api_error(
                StatusCode::UNAUTHORIZED,
                "Connexion SSO oussamma.tn requise pour enregistrer ton score.",
            )
        })?;
        let user = resolve_user_from_token(state, &token)?;
        Ok(AuthUser { user })
    }
}

impl FromRequestParts<AppState> for OptionalAuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let Some(token) = extract_bearer_token(parts) else {
            return Ok(OptionalAuthUser { user: None });
        };
        Ok(OptionalAuthUser {
            user: resolve_user_from_token(state, &token).ok(),
        })
    }
}

impl FromRequestParts<AppState> for SuperAdmin {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let auth = AuthUser::from_request_parts(parts, state).await?;
        if !auth.user.is_superadmin {
            return Err(api_error(
                StatusCode::FORBIDDEN,
                "Accès réservé au Super-Admin.",
            ));
        }
        Ok(SuperAdmin { user: auth.user })
    }
}

pub fn redirect_uri_for_slug(public_base_url: &str, slug: &str) -> String {
    if slug == "oussamma" {
        if let Ok(custom) = std::env::var("OUSSAMMA_SSO_REDIRECT_URI") {
            let trimmed = custom.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        return format!("{}/callback", public_base_url.trim_end_matches('/'));
    }
    format!(
        "{}/api/auth/sso/{}/callback",
        public_base_url.trim_end_matches('/'),
        slug
    )
}

fn load_provider_by_slug(
    conn: &rusqlite::Connection,
    slug: &str,
) -> Result<Option<SsoProvider>, String> {
    conn.query_row(
        "SELECT id, slug, name, issuer_url, authorize_url, token_url, userinfo_url,
                client_id, client_secret, scopes, is_active
         FROM sso_providers WHERE slug = ?1",
        params![slug],
        |r| {
            Ok(SsoProvider {
                id: r.get(0)?,
                slug: r.get(1)?,
                name: r.get(2)?,
                issuer_url: r.get(3)?,
                authorize_url: r.get(4)?,
                token_url: r.get(5)?,
                userinfo_url: r.get(6)?,
                client_id: r.get(7)?,
                client_secret: r.get(8)?,
                scopes: r.get(9)?,
                is_active: r.get::<_, i64>(10)? != 0,
            })
        },
    )
    .optional()
    .map_err(|e| e.to_string())
}

fn random_b64(len: usize) -> String {
    let mut bytes = vec![0u8; len];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

#[derive(Debug, Deserialize)]
struct OidcDiscoveryDoc {
    authorization_endpoint: Option<String>,
    token_endpoint: Option<String>,
    userinfo_endpoint: Option<String>,
}

async fn resolve_oidc_endpoints(
    http: &reqwest::Client,
    provider: &SsoProvider,
) -> Result<(String, String, String), String> {
    if !provider.authorize_url.is_empty() && !provider.token_url.is_empty() {
        return Ok((
            provider.authorize_url.clone(),
            provider.token_url.clone(),
            provider.userinfo_url.clone(),
        ));
    }
    if provider.issuer_url.is_empty() {
        return Err("URLs OIDC ou Issuer URL manquantes.".to_string());
    }
    let disc_url = format!(
        "{}/.well-known/openid-configuration",
        provider.issuer_url.trim_end_matches('/')
    );
    let resp = http
        .get(&disc_url)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("Discovery error: {e}"))?;
    let doc: OidcDiscoveryDoc = resp
        .json()
        .await
        .map_err(|e| format!("Discovery JSON error: {e}"))?;
    Ok((
        doc.authorization_endpoint.unwrap_or_default(),
        doc.token_endpoint.unwrap_or_default(),
        doc.userinfo_endpoint.unwrap_or_default(),
    ))
}

fn html_error(title: &str, msg: &str) -> Response {
    Html(format!(
        r#"<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>{title}</title>
        <style>body{{font-family:system-ui,sans-serif;background:#090b16;color:#f1f5f9;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px}}
        .card{{background:#12172a;border:1px solid #263152;border-radius:16px;padding:32px;max-width:460px;box-shadow:0 12px 32px rgba(0,0,0,.4)}}
        h1{{color:#fb7185;margin:0 0 12px;font-size:22px}}p{{line-height:1.5;color:#cbd5e1}}
        a{{display:inline-block;margin-top:16px;padding:10px 18px;border-radius:999px;background:#22d3ee;color:#050816;text-decoration:none;font-weight:700}}</style>
        </head><body><div class="card"><h1>{title}</h1><p>{msg}</p><a href="/">Retour à oussamma Arcade</a></div></body></html>"#
    ))
    .into_response()
}

pub async fn providers_handler(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    let conn = state.db.lock().map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock"))?;
    let sso_ready = load_provider_by_slug(&conn, "oussamma")
        .ok()
        .flatten()
        .map(|p| p.is_active && !p.client_id.trim().is_empty())
        .unwrap_or(false);
    Ok(Json(json!({
        "sso_enabled": sso_ready,
        "sso_login_url": "/api/auth/sso/oussamma/start",
        "sandbox_enabled": state.allow_dev_sandbox,
        "redirect_uri": redirect_uri_for_slug(&state.public_base_url, "oussamma")
    })))
}

pub async fn me_handler(auth: AuthUser) -> ApiResult<serde_json::Value> {
    Ok(Json(json!({ "user": auth.user })))
}

pub async fn sso_start_handler(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Response {
    let prov = match state
        .db
        .lock()
        .ok()
        .and_then(|c| load_provider_by_slug(&c, &slug).ok().flatten())
    {
        Some(p) if p.is_active => p,
        _ => return html_error("SSO indisponible", "Ce fournisseur SSO n'est pas actif."),
    };
    if prov.client_id.trim().is_empty() {
        return html_error(
            "SSO non configuré",
            "Veuillez renseigner OUSSAMMA_SSO_CLIENT_ID et OUSSAMMA_SSO_CLIENT_SECRET sur Coolify après avoir créé le client OIDC sur oussamma.tn.",
        );
    }
    let (auth_url, _, _) = match resolve_oidc_endpoints(&state.http_client, &prov).await {
        Ok(urls) => urls,
        Err(e) => return html_error("Erreur OIDC Discovery", &e),
    };

    let state_token = random_b64(24);
    let verifier = random_b64(32);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let redirect_uri = redirect_uri_for_slug(&state.public_base_url, &slug);

    if let Ok(conn) = state.db.lock() {
        let now = Utc::now().timestamp();
        let _ = conn.execute("DELETE FROM sso_states WHERE created_at < ?1", params![now - 900]);
        let _ = conn.execute(
            "INSERT INTO sso_states (state, provider_slug, code_verifier, redirect_uri, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![state_token, slug, verifier, redirect_uri, now],
        );
    }

    let sep = if auth_url.contains('?') { "&" } else { "?" };
    let target = format!(
        "{auth_url}{sep}response_type=code&client_id={}&redirect_uri={}&scope={}&state={}&code_challenge={}&code_challenge_method=S256",
        urlencoding::encode(prov.client_id.trim()),
        urlencoding::encode(&redirect_uri),
        urlencoding::encode(prov.scopes.trim()),
        urlencoding::encode(&state_token),
        urlencoding::encode(&challenge),
    );
    Redirect::temporary(&target).into_response()
}

#[derive(Debug, Deserialize)]
pub struct SsoCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

pub async fn sso_callback_oussamma_handler(
    state: State<AppState>,
    q: Query<SsoCallbackQuery>,
) -> Response {
    sso_callback_handler(state, Path("oussamma".to_string()), q).await
}

pub async fn sso_callback_handler(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Query(q): Query<SsoCallbackQuery>,
) -> Response {
    if let Some(err) = q.error {
        return html_error("Connexion refusée", &q.error_description.unwrap_or(err));
    }
    let (Some(code), Some(state_tok)) = (q.code, q.state) else {
        return html_error("Paramètres manquants", "Code OIDC ou state absent.");
    };

    let saved = state.db.lock().ok().and_then(|c| {
        let row = c
            .query_row(
                "SELECT code_verifier, redirect_uri FROM sso_states WHERE state = ?1 AND provider_slug = ?2",
                params![state_tok, slug],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()
            .ok()
            .flatten();
        let _ = c.execute("DELETE FROM sso_states WHERE state = ?1", params![state_tok]);
        row
    });
    let Some((verifier, redirect_uri)) = saved else {
        return html_error("Session SSO expirée", "Veuillez relancer la connexion SSO.");
    };

    let prov = match state
        .db
        .lock()
        .ok()
        .and_then(|c| load_provider_by_slug(&c, &slug).ok().flatten())
    {
        Some(p) => p,
        None => return html_error("Fournisseur inconnu", "Fournisseur SSO introuvable."),
    };
    let (_, token_url, userinfo_url) = match resolve_oidc_endpoints(&state.http_client, &prov).await {
        Ok(urls) => urls,
        Err(e) => return html_error("Erreur OIDC Discovery", &e),
    };

    let tok_resp = match state
        .http_client
        .post(&token_url)
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("client_id", prov.client_id.trim()),
            ("client_secret", prov.client_secret.trim()),
            ("code_verifier", verifier.as_str()),
        ])
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return html_error("Erreur token OIDC", &e.to_string()),
    };
    if !tok_resp.status().is_success() {
        let txt = tok_resp.text().await.unwrap_or_default();
        return html_error("Échange token OIDC échoué", &txt);
    }
    let tok_json: serde_json::Value = match tok_resp.json().await {
        Ok(v) => v,
        Err(e) => return html_error("Token JSON invalide", &e.to_string()),
    };
    let access_token = tok_json["access_token"].as_str().unwrap_or_default();
    if access_token.is_empty() {
        return html_error("Token vide", "Aucun access_token retourné par le SSO.");
    }

    let ui_resp = match state
        .http_client
        .get(&userinfo_url)
        .bearer_auth(access_token)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return html_error("Erreur userinfo", &e.to_string()),
    };
    let ui: serde_json::Value = match ui_resp.json().await {
        Ok(v) => v,
        Err(e) => return html_error("Userinfo JSON invalide", &e.to_string()),
    };

    let email = ui["email"].as_str().unwrap_or_default().trim().to_lowercase();
    if email.is_empty() {
        return html_error("Email manquant", "Le SSO n'a pas renvoyé d'adresse e-mail.");
    }
    let name = ui["name"]
        .as_str()
        .or_else(|| ui["preferred_username"].as_str())
        .unwrap_or("")
        .to_string();
    let avatar = ui["picture"].as_str().unwrap_or("").to_string();
    let sub = ui["sub"].as_str().unwrap_or("").to_string();
    let role_claim = ui["role"].as_str().unwrap_or("");
    let is_superadmin = email == state.superadmin_email.to_lowercase()
        || role_claim == "super-admin"
        || role_claim == "superadmin";

    let user = {
        let Ok(conn) = state.db.lock() else {
            return html_error("Erreur interne", "DB lock failed.");
        };
        match upsert_sso_user(&conn, &email, &name, &avatar, &slug, &sub, is_superadmin) {
            Ok(u) => u,
            Err(e) => return html_error("Erreur création joueur", &e),
        }
    };

    let jwt = match create_session_jwt(user.id, &user.email, &state.jwt_secret) {
        Ok(t) => t,
        Err(e) => return html_error("Erreur session", &e),
    };
    Redirect::temporary(&format!("/#token={}", urlencoding::encode(&jwt))).into_response()
}

#[derive(Debug, Deserialize)]
pub struct DevLoginInput {
    pub email: Option<String>,
    pub name: Option<String>,
}

pub async fn dev_login_handler(
    State(state): State<AppState>,
    Json(input): Json<DevLoginInput>,
) -> ApiResult<serde_json::Value> {
    if !state.allow_dev_sandbox {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "Connexion sandbox désactivée en production.",
        ));
    }
    let email = input
        .email
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| state.superadmin_email.clone());
    let name = input
        .name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Oussama (Dev)".to_string());
    let is_super = email.trim().to_lowercase() == state.superadmin_email.to_lowercase();
    let user = {
        let conn = state
            .db
            .lock()
            .map_err(|_| api_error(StatusCode::INTERNAL_SERVER_ERROR, "DB lock"))?;
        upsert_sso_user(&conn, &email, &name, "", "sandbox", "dev-local", is_super)
            .map_err(db_err)?
    };
    let token = create_session_jwt(user.id, &user.email, &state.jwt_secret)
        .map_err(|e| api_error(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "token": token, "user": user })))
}
