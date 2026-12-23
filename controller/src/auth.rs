//! Session cookie management, route protection middleware, Argon2 password auth, and WebAuthn passkeys.

use std::time::{Duration, Instant};

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{Extension, Request, State},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Redirect, Response},
    Json,
};
use axum_extra::extract::cookie::{Cookie, PrivateCookieJar, SameSite};
use shared::{
    ApiError, AuthCredentialsRequest, AuthStatusResponse, AuthSuccessResponse,
    PasskeyLoginStartRequest,
};
use uuid::Uuid;
use webauthn_rs::prelude::{PublicKeyCredential, RegisterPublicKeyCredential};

use crate::db;
use crate::state::AppState;

const SESSION_COOKIE: &str = "sd_session";
const CHALLENGE_COOKIE: &str = "sd_webauthn_challenge";
const SESSION_TTL_SECS: i64 = 7 * 24 * 60 * 60;
const CHALLENGE_TTL: Duration = Duration::from_secs(5 * 60);

/// Authenticated user attached to request extensions by `auth_middleware`.
#[derive(Debug, Clone)]
pub struct AuthenticatedUser {
    pub user_id: String,
    pub username: String,
}

fn api_err(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ApiError::new(msg))).into_response()
}

fn build_session_cookie(token: String) -> Cookie<'static> {
    Cookie::build((SESSION_COOKIE, token))
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(true)
        .path("/")
        .max_age(time::Duration::seconds(SESSION_TTL_SECS))
        .build()
}

fn clear_cookie(name: &'static str) -> Cookie<'static> {
    Cookie::build((name, ""))
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(true)
        .path("/")
        .max_age(time::Duration::seconds(0))
        .build()
}

fn build_challenge_cookie(id: String) -> Cookie<'static> {
    Cookie::build((CHALLENGE_COOKIE, id))
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(true)
        .path("/")
        .max_age(time::Duration::seconds(CHALLENGE_TTL.as_secs() as i64))
        .build()
}

fn is_public_asset(path: &str) -> bool {
    const EXTENSIONS: &[&str] = &[
        ".css", ".js", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".woff", ".woff2", ".ttf",
        ".map", ".webp",
    ];
    let lower = path.to_ascii_lowercase();
    EXTENSIONS.iter().any(|ext| lower.ends_with(ext))
}

fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("password hashing failed: {e}"))
}

fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

fn new_random_id() -> String {
    let mut bytes = [0u8; 16];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut bytes);
    hex::encode(bytes)
}

async fn prune_expired_challenges(state: &AppState) {
    let now = Instant::now();
    state
        .pending_reg
        .write()
        .await
        .retain(|_, (_, exp)| *exp > now);
    state
        .pending_auth
        .write()
        .await
        .retain(|_, (_, exp)| *exp > now);
}

/// Global authentication and initial-setup gate middleware.
pub async fn auth_middleware(
    State(state): State<AppState>,
    jar: PrivateCookieJar,
    mut req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path().to_string();

    if is_public_asset(&path) || path == "/api/auth/status" {
        return next.run(req).await;
    }

    let user_count = match db::user_count(&state.db).await {
        Ok(cnt) => cnt,
        Err(err) => {
            tracing::error!("database error in auth middleware: {err:#}");
            return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Internal database error");
        }
    };

    if user_count == 0 {
        if path == "/setup.html" || path == "/api/auth/setup" {
            return next.run(req).await;
        }
        if path.starts_with("/api/") {
            return api_err(StatusCode::UNAUTHORIZED, "Initial setup required");
        }
        return Redirect::to("/setup.html").into_response();
    }

    // Attempt to resolve an authenticated session if a cookie is present.
    let session_user = if let Some(cookie) = jar.get(SESSION_COOKIE) {
        match db::get_session_user(&state.db, cookie.value()).await {
            Ok(user) => user,
            Err(err) => {
                tracing::error!("session lookup error: {err:#}");
                None
            }
        }
    } else {
        None
    };

    if let Some(user) = session_user {
        if path == "/setup.html" || path == "/login.html" {
            return Redirect::to("/").into_response();
        }
        req.extensions_mut().insert(AuthenticatedUser {
            user_id: user.user_id,
            username: user.username,
        });
        return next.run(req).await;
    }

    // Unauthenticated with admin user present.
    if path == "/login.html"
        || path == "/api/auth/login"
        || path == "/api/auth/logout"
        || path.starts_with("/api/auth/passkey/login/")
    {
        return next.run(req).await;
    }

    if path.starts_with("/api/") {
        return api_err(StatusCode::UNAUTHORIZED, "Authentication required");
    }

    Redirect::to("/login.html").into_response()
}

/// `GET /api/auth/status`
pub async fn auth_status(
    State(state): State<AppState>,
    jar: PrivateCookieJar,
) -> impl IntoResponse {
    let setup_complete = db::user_count(&state.db)
        .await
        .map(|c| c > 0)
        .unwrap_or(false);

    let session_user = if setup_complete {
        if let Some(cookie) = jar.get(SESSION_COOKIE) {
            db::get_session_user(&state.db, cookie.value())
                .await
                .ok()
                .flatten()
        } else {
            None
        }
    } else {
        None
    };

    Json(AuthStatusResponse {
        setup_complete,
        authenticated: session_user.is_some(),
        username: session_user.map(|u| u.username),
    })
}

/// `POST /api/auth/setup`
pub async fn setup(
    State(state): State<AppState>,
    jar: PrivateCookieJar,
    Json(body): Json<AuthCredentialsRequest>,
) -> Response {
    let username = body.username.trim();
    if username.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "Username is required");
    }
    if body.password.len() < 8 {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Password must be at least 8 characters",
        );
    }

    let password_hash = match hash_password(&body.password) {
        Ok(h) => h,
        Err(err) => {
            tracing::error!("{err}");
            return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Failed to hash password");
        }
    };

    let created = match db::create_initial_admin(&state.db, username, &password_hash).await {
        Ok(Some(user)) => user,
        Ok(None) => return api_err(StatusCode::FORBIDDEN, "Setup is already complete"),
        Err(err) => {
            tracing::error!("setup failed: {err:#}");
            return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Failed to create admin user");
        }
    };

    let token = match db::create_session(&state.db, &created.id, SESSION_TTL_SECS).await {
        Ok(t) => t,
        Err(err) => {
            tracing::error!("failed creating session after setup: {err:#}");
            return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Failed to create session");
        }
    };

    let updated_jar = jar.add(build_session_cookie(token));
    (
        updated_jar,
        Json(AuthSuccessResponse {
            ok: true,
            username: created.username,
        }),
    )
        .into_response()
}

/// `POST /api/auth/login`
pub async fn login(
    State(state): State<AppState>,
    jar: PrivateCookieJar,
    Json(body): Json<AuthCredentialsRequest>,
) -> Response {
    let username = body.username.trim();
    if username.is_empty() || body.password.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "Username and password are required");
    }

    let user = match db::find_user_by_username(&state.db, username).await {
        Ok(Some(u)) => u,
        Ok(None) => return api_err(StatusCode::UNAUTHORIZED, "Invalid username or password"),
        Err(err) => {
            tracing::error!("login lookup failed: {err:#}");
            return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Database error");
        }
    };

    if !verify_password(&body.password, &user.password_hash) {
        return api_err(StatusCode::UNAUTHORIZED, "Invalid username or password");
    }

    let token = match db::create_session(&state.db, &user.id, SESSION_TTL_SECS).await {
        Ok(t) => t,
        Err(err) => {
            tracing::error!("failed creating session on login: {err:#}");
            return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Failed to create session");
        }
    };

    let updated_jar = jar.add(build_session_cookie(token));
    (
        updated_jar,
        Json(AuthSuccessResponse {
            ok: true,
            username: user.username,
        }),
    )
        .into_response()
}

/// `POST /api/auth/logout`
pub async fn logout(State(state): State<AppState>, jar: PrivateCookieJar) -> Response {
    if let Some(cookie) = jar.get(SESSION_COOKIE) {
        let _ = db::delete_session(&state.db, cookie.value()).await;
    }
    let updated_jar = jar.remove(clear_cookie(SESSION_COOKIE));
    (updated_jar, Json(serde_json::json!({ "ok": true }))).into_response()
}

/// `POST /api/auth/passkey/register/start` (authenticated)
pub async fn passkey_register_start(
    State(state): State<AppState>,
    Extension(user): Extension<AuthenticatedUser>,
) -> Response {
    prune_expired_challenges(&state).await;

    let user_uuid = Uuid::parse_str(&user.user_id).unwrap_or_else(|_| Uuid::new_v4());
    let existing = db::list_passkeys_for_user(&state.db, &user.user_id)
        .await
        .unwrap_or_default();
    let exclude_ids: Vec<_> = existing
        .into_iter()
        .map(|p| p.passkey.cred_id().clone())
        .collect();
    let exclude_opt = if exclude_ids.is_empty() {
        None
    } else {
        Some(exclude_ids)
    };

    match state.webauthn.start_passkey_registration(
        user_uuid,
        &user.username,
        &user.username,
        exclude_opt,
    ) {
        Ok((ccr, reg_state)) => {
            state.pending_reg.write().await.insert(
                user.user_id.clone(),
                (reg_state, Instant::now() + CHALLENGE_TTL),
            );
            (StatusCode::OK, Json(ccr)).into_response()
        }
        Err(err) => {
            tracing::error!("passkey register start failed: {err:?}");
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to start passkey registration",
            )
        }
    }
}

/// `POST /api/auth/passkey/register/finish` (authenticated)
pub async fn passkey_register_finish(
    State(state): State<AppState>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(cred): Json<RegisterPublicKeyCredential>,
) -> Response {
    let Some((reg_state, expires_at)) = state.pending_reg.write().await.remove(&user.user_id)
    else {
        return api_err(
            StatusCode::BAD_REQUEST,
            "No pending passkey registration challenge",
        );
    };
    if Instant::now() > expires_at {
        return api_err(StatusCode::BAD_REQUEST, "Passkey registration challenge expired");
    }

    let passkey = match state.webauthn.finish_passkey_registration(&cred, &reg_state) {
        Ok(pk) => pk,
        Err(err) => {
            tracing::warn!("passkey registration verification failed: {err:?}");
            return api_err(StatusCode::BAD_REQUEST, "Passkey verification failed");
        }
    };

    let name = format!("Passkey {}", chrono::Utc::now().format("%Y-%m-%d %H:%M UTC"));
    if let Err(err) = db::insert_passkey(&state.db, &user.user_id, &name, &passkey).await {
        tracing::error!("failed storing passkey: {err:#}");
        return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Failed to store passkey");
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({ "ok": true, "name": name })),
    )
        .into_response()
}

/// `POST /api/auth/passkey/login/start` (unauthenticated)
pub async fn passkey_login_start(
    State(state): State<AppState>,
    jar: PrivateCookieJar,
    body: Option<Json<PasskeyLoginStartRequest>>,
) -> Response {
    prune_expired_challenges(&state).await;

    let username_opt = body
        .and_then(|Json(b)| b.username)
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty());

    let records = if let Some(username) = username_opt {
        match db::find_user_by_username(&state.db, &username).await {
            Ok(Some(user)) => db::list_passkeys_for_user(&state.db, &user.id)
                .await
                .unwrap_or_default(),
            Ok(None) => Vec::new(),
            Err(err) => {
                tracing::error!("failed looking up user for passkey login: {err:#}");
                return api_err(StatusCode::INTERNAL_SERVER_ERROR, "Database error");
            }
        }
    } else {
        db::list_all_passkeys(&state.db).await.unwrap_or_default()
    };

    if records.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "No passkeys registered");
    }

    let allow_creds: Vec<_> = records.into_iter().map(|r| r.passkey).collect();
    match state.webauthn.start_passkey_authentication(&allow_creds) {
        Ok((rcr, auth_state)) => {
            let challenge_id = new_random_id();
            state.pending_auth.write().await.insert(
                challenge_id.clone(),
                (auth_state, Instant::now() + CHALLENGE_TTL),
            );
            let updated_jar = jar.add(build_challenge_cookie(challenge_id));
            (updated_jar, Json(rcr)).into_response()
        }
        Err(err) => {
            tracing::error!("passkey login start failed: {err:?}");
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to start passkey authentication",
            )
        }
    }
}

/// `POST /api/auth/passkey/login/finish` (unauthenticated)
pub async fn passkey_login_finish(
    State(state): State<AppState>,
    jar: PrivateCookieJar,
    Json(cred): Json<PublicKeyCredential>,
) -> Response {
    let Some(challenge_cookie) = jar.get(CHALLENGE_COOKIE) else {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Missing passkey authentication challenge cookie",
        );
    };
    let challenge_id = challenge_cookie.value().to_string();
    let cleared_jar = jar.remove(clear_cookie(CHALLENGE_COOKIE));

    let Some((auth_state, expires_at)) = state.pending_auth.write().await.remove(&challenge_id)
    else {
        return (
            cleared_jar,
            (
                StatusCode::BAD_REQUEST,
                Json(ApiError::new("No pending passkey authentication challenge")),
            ),
        )
            .into_response();
    };

    if Instant::now() > expires_at {
        return (
            cleared_jar,
            (
                StatusCode::BAD_REQUEST,
                Json(ApiError::new("Passkey authentication challenge expired")),
            ),
        )
            .into_response();
    }

    let auth_result = match state.webauthn.finish_passkey_authentication(&cred, &auth_state) {
        Ok(res) => res,
        Err(err) => {
            tracing::warn!("passkey authentication failed: {err:?}");
            return (
                cleared_jar,
                (
                    StatusCode::UNAUTHORIZED,
                    Json(ApiError::new("Passkey authentication failed")),
                ),
            )
                .into_response();
        }
    };

    let matched_cred_hex = hex::encode(auth_result.cred_id().as_slice());
    let all_records = match db::list_all_passkeys(&state.db).await {
        Ok(r) => r,
        Err(err) => {
            tracing::error!("failed reading passkeys after auth: {err:#}");
            return (
                cleared_jar,
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ApiError::new("Database error")),
                ),
            )
                .into_response();
        }
    };

    let Some(mut record) = all_records
        .into_iter()
        .find(|r| r.cred_id == matched_cred_hex)
    else {
        return (
            cleared_jar,
            (
                StatusCode::UNAUTHORIZED,
                Json(ApiError::new("Passkey credential not recognized")),
            ),
        )
            .into_response();
    };

    if record.passkey.update_credential(&auth_result).unwrap_or(false) {
        let _ = db::update_passkey(&state.db, &record.cred_id, &record.passkey).await;
    }

    let username = db::find_username_by_id(&state.db, &record.user_id)
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| "admin".to_string());

    let token = match db::create_session(&state.db, &record.user_id, SESSION_TTL_SECS).await {
        Ok(t) => t,
        Err(err) => {
            tracing::error!("failed creating session after passkey login: {err:#}");
            return (
                cleared_jar,
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ApiError::new("Failed to create session")),
                ),
            )
                .into_response();
        }
    };

    let final_jar = cleared_jar.add(build_session_cookie(token));
    (
        final_jar,
        Json(AuthSuccessResponse {
            ok: true,
            username,
        }),
    )
        .into_response()
}
