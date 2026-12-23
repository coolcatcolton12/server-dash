//! SQLite database connection, auto-migrations, and auth/passkey/session queries.

use anyhow::{Context, Result};
use axum_extra::extract::cookie::Key;
use chrono::Utc;
use sqlx::{sqlite::SqlitePoolOptions, Row, SqlitePool};
use uuid::Uuid;
use webauthn_rs::prelude::Passkey;

#[derive(Debug, Clone)]
pub struct UserRecord {
    pub id: String,
    pub username: String,
    pub password_hash: String,
}

#[derive(Debug, Clone)]
pub struct SessionUser {
    pub user_id: String,
    pub username: String,
}

#[derive(Debug, Clone)]
pub struct PasskeyRecord {
    pub user_id: String,
    pub cred_id: String,
    pub passkey: Passkey,
}

#[derive(Debug, Clone)]
pub struct NodeRecord {
    pub id: String,
    pub name: String,
    pub role: shared::NodeRole,
    pub url: String,
    pub advertise_url: Option<String>,
    pub token: String,
}

/// Connect to SQLite and run idempotent schema migrations.
pub async fn init_db(database_url: &str) -> Result<SqlitePool> {
    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect(database_url)
        .await
        .with_context(|| format!("failed to connect to SQLite database '{database_url}'"))?;

    sqlx::query("PRAGMA foreign_keys = ON;")
        .execute(&pool)
        .await
        .context("failed to enable SQLite foreign keys")?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        "#,
    )
    .execute(&pool)
    .await
    .context("failed to migrate users table")?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS passkeys (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            cred_id TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            passkey_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        "#,
    )
    .execute(&pool)
    .await
    .context("failed to migrate passkeys table")?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL
        );
        "#,
    )
    .execute(&pool)
    .await
    .context("failed to migrate sessions table")?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS app_meta (
            key TEXT PRIMARY KEY,
            value BLOB NOT NULL
        );
        "#,
    )
    .execute(&pool)
    .await
    .context("failed to migrate app_meta table")?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS nodes (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'node',
            url TEXT NOT NULL,
            advertise_url TEXT,
            token TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        "#,
    )
    .execute(&pool)
    .await
    .context("failed to migrate nodes table")?;

    Ok(pool)
}

/// Retrieve the persisted 64-byte cookie encryption key, generating and storing one on first boot.
pub async fn get_or_create_cookie_key(pool: &SqlitePool) -> Result<Key> {
    if let Some(row) = sqlx::query("SELECT value FROM app_meta WHERE key = 'cookie_key'")
        .fetch_optional(pool)
        .await
        .context("failed to query cookie_key")?
    {
        let raw: Vec<u8> = row.get("value");
        if raw.len() == 64 {
            return Ok(Key::from(&raw));
        }
    }

    let key = Key::generate();
    let master = key.master().to_vec();
    sqlx::query(
        "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('cookie_key', ?1)",
    )
    .bind(master)
    .execute(pool)
    .await
    .context("failed to persist cookie_key")?;
    Ok(key)
}

pub async fn user_count(pool: &SqlitePool) -> Result<i64> {
    let row = sqlx::query("SELECT COUNT(*) AS cnt FROM users")
        .fetch_one(pool)
        .await
        .context("failed to count users")?;
    Ok(row.get::<i64, _>("cnt"))
}

/// Atomically create the initial admin user only if the `users` table is empty.
pub async fn create_initial_admin(
    pool: &SqlitePool,
    username: &str,
    password_hash: &str,
) -> Result<Option<UserRecord>> {
    let mut tx = pool.begin().await.context("failed to begin transaction")?;
    let count: i64 = sqlx::query("SELECT COUNT(*) AS cnt FROM users")
        .fetch_one(&mut *tx)
        .await
        .context("failed to count users in setup tx")?
        .get("cnt");
    if count > 0 {
        tx.rollback().await.ok();
        return Ok(None);
    }

    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO users (id, username, password_hash, created_at) VALUES (?1, ?2, ?3, ?4)",
    )
    .bind(&id)
    .bind(username)
    .bind(password_hash)
    .bind(&now)
    .execute(&mut *tx)
    .await
    .context("failed to insert initial admin user")?;

    tx.commit().await.context("failed to commit setup tx")?;
    Ok(Some(UserRecord {
        id,
        username: username.to_string(),
        password_hash: password_hash.to_string(),
    }))
}

pub async fn find_user_by_username(
    pool: &SqlitePool,
    username: &str,
) -> Result<Option<UserRecord>> {
    let row = sqlx::query(
        "SELECT id, username, password_hash FROM users WHERE username = ?1",
    )
    .bind(username)
    .fetch_optional(pool)
    .await
    .context("failed to look up user by username")?;

    Ok(row.map(|r| UserRecord {
        id: r.get("id"),
        username: r.get("username"),
        password_hash: r.get("password_hash"),
    }))
}

pub async fn create_session(pool: &SqlitePool, user_id: &str, ttl_secs: i64) -> Result<String> {
    let mut bytes = [0u8; 32];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut bytes);
    let token = hex::encode(bytes);
    let now = Utc::now().timestamp();
    let expires_at = now + ttl_secs;

    sqlx::query(
        "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)",
    )
    .bind(&token)
    .bind(user_id)
    .bind(expires_at)
    .bind(now)
    .execute(pool)
    .await
    .context("failed to create session")?;

    // Opportunistically clean up expired sessions.
    let _ = sqlx::query("DELETE FROM sessions WHERE expires_at < ?1")
        .bind(now)
        .execute(pool)
        .await;

    Ok(token)
}

pub async fn get_session_user(pool: &SqlitePool, token: &str) -> Result<Option<SessionUser>> {
    let now = Utc::now().timestamp();
    let row = sqlx::query(
        r#"
        SELECT u.id AS user_id, u.username AS username, s.expires_at AS expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?1
        "#,
    )
    .bind(token)
    .fetch_optional(pool)
    .await
    .context("failed to query session")?;

    let Some(row) = row else {
        return Ok(None);
    };

    let expires_at: i64 = row.get("expires_at");
    if expires_at < now {
        let _ = delete_session(pool, token).await;
        return Ok(None);
    }

    Ok(Some(SessionUser {
        user_id: row.get("user_id"),
        username: row.get("username"),
    }))
}

pub async fn delete_session(pool: &SqlitePool, token: &str) -> Result<()> {
    sqlx::query("DELETE FROM sessions WHERE token = ?1")
        .bind(token)
        .execute(pool)
        .await
        .context("failed to delete session")?;
    Ok(())
}

pub async fn insert_passkey(
    pool: &SqlitePool,
    user_id: &str,
    name: &str,
    passkey: &Passkey,
) -> Result<()> {
    let cred_id = hex::encode(passkey.cred_id().as_slice());
    let json = serde_json::to_string(passkey).context("failed to serialize passkey")?;
    let now = Utc::now().to_rfc3339();

    sqlx::query(
        "INSERT INTO passkeys (user_id, cred_id, name, passkey_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
    )
    .bind(user_id)
    .bind(&cred_id)
    .bind(name)
    .bind(&json)
    .bind(&now)
    .execute(pool)
    .await
    .context("failed to insert passkey")?;
    Ok(())
}

pub async fn list_passkeys_for_user(pool: &SqlitePool, user_id: &str) -> Result<Vec<PasskeyRecord>> {
    let rows = sqlx::query(
        "SELECT user_id, cred_id, passkey_json FROM passkeys WHERE user_id = ?1",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
    .context("failed to list user passkeys")?;
    decode_passkey_rows(rows)
}

pub async fn list_all_passkeys(pool: &SqlitePool) -> Result<Vec<PasskeyRecord>> {
    let rows = sqlx::query("SELECT user_id, cred_id, passkey_json FROM passkeys")
        .fetch_all(pool)
        .await
        .context("failed to list all passkeys")?;
    decode_passkey_rows(rows)
}

fn decode_passkey_rows(rows: Vec<sqlx::sqlite::SqliteRow>) -> Result<Vec<PasskeyRecord>> {
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let json: String = r.get("passkey_json");
        let passkey: Passkey =
            serde_json::from_str(&json).context("failed to deserialize stored passkey")?;
        out.push(PasskeyRecord {
            user_id: r.get("user_id"),
            cred_id: r.get("cred_id"),
            passkey,
        });
    }
    Ok(out)
}

pub async fn update_passkey(pool: &SqlitePool, cred_id: &str, passkey: &Passkey) -> Result<()> {
    let json = serde_json::to_string(passkey).context("failed to serialize updated passkey")?;
    sqlx::query("UPDATE passkeys SET passkey_json = ?1 WHERE cred_id = ?2")
        .bind(&json)
        .bind(cred_id)
        .execute(pool)
        .await
        .context("failed to update passkey")?;
    Ok(())
}

pub async fn find_username_by_id(pool: &SqlitePool, user_id: &str) -> Result<Option<String>> {
    let row = sqlx::query("SELECT username FROM users WHERE id = ?1")
        .bind(user_id)
        .fetch_optional(pool)
        .await
        .context("failed to look up username by id")?;
    Ok(row.map(|r| r.get("username")))
}

fn parse_node_role(raw: &str) -> shared::NodeRole {
    if raw.eq_ignore_ascii_case("host") {
        shared::NodeRole::Host
    } else {
        shared::NodeRole::Node
    }
}

fn node_role_str(role: shared::NodeRole) -> &'static str {
    match role {
        shared::NodeRole::Host => "host",
        shared::NodeRole::Node => "node",
    }
}

fn decode_node_row(row: &sqlx::sqlite::SqliteRow) -> NodeRecord {
    let role_str: String = row.get("role");
    let advertise_url: Option<String> = row.get("advertise_url");
    NodeRecord {
        id: row.get("id"),
        name: row.get("name"),
        role: parse_node_role(&role_str),
        url: row.get("url"),
        advertise_url: advertise_url.filter(|s| !s.trim().is_empty()),
        token: row.get("token"),
    }
}

/// Seed initial nodes from `controller.toml` into SQLite without overwriting existing rows.
pub async fn seed_nodes_from_config(
    pool: &SqlitePool,
    nodes: &[crate::config::NodeConfig],
) -> Result<()> {
    let now = Utc::now().to_rfc3339();
    for node in nodes {
        let role_str = match node.role.as_deref().map(str::trim) {
            Some(r) if r.eq_ignore_ascii_case("host") => "host",
            Some(r) if r.eq_ignore_ascii_case("node") => "node",
            _ => {
                let id_lower = node.id.to_ascii_lowercase();
                let url_lower = node.url.to_ascii_lowercase();
                if id_lower.contains("host")
                    || url_lower.contains("127.0.0.1")
                    || url_lower.contains("localhost")
                {
                    "host"
                } else {
                    "node"
                }
            }
        };

        let url = node.url.trim().trim_end_matches('/').to_string();
        let advertise_url = node
            .advertise_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.trim_end_matches('/').to_string());

        sqlx::query(
            r#"
            INSERT OR IGNORE INTO nodes (id, name, role, url, advertise_url, token, created_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            "#,
        )
        .bind(&node.id)
        .bind(&node.name)
        .bind(role_str)
        .bind(&url)
        .bind(&advertise_url)
        .bind(&node.token)
        .bind(&now)
        .execute(pool)
        .await
        .with_context(|| format!("failed to seed node '{}' from config", node.id))?;
    }
    Ok(())
}

/// Return all registered nodes ordered with `host` nodes first, then alphabetically by `name`.
pub async fn list_nodes(pool: &SqlitePool) -> Result<Vec<NodeRecord>> {
    let rows = sqlx::query(
        r#"
        SELECT id, name, role, url, advertise_url, token
        FROM nodes
        ORDER BY CASE WHEN role = 'host' THEN 0 ELSE 1 END ASC, name ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .context("failed to list nodes")?;

    Ok(rows.iter().map(decode_node_row).collect())
}

/// Fetch a single node record by its ID.
pub async fn get_node(pool: &SqlitePool, id: &str) -> Result<Option<NodeRecord>> {
    let row = sqlx::query(
        "SELECT id, name, role, url, advertise_url, token FROM nodes WHERE id = ?1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .with_context(|| format!("failed to get node '{id}'"))?;

    Ok(row.as_ref().map(decode_node_row))
}

/// Insert a new node record into SQLite.
pub async fn insert_node(pool: &SqlitePool, record: &NodeRecord) -> Result<()> {
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"
        INSERT INTO nodes (id, name, role, url, advertise_url, token, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        "#,
    )
    .bind(&record.id)
    .bind(&record.name)
    .bind(node_role_str(record.role))
    .bind(&record.url)
    .bind(&record.advertise_url)
    .bind(&record.token)
    .bind(&now)
    .execute(pool)
    .await
    .with_context(|| format!("failed to insert node '{}'", record.id))?;
    Ok(())
}

/// Delete a node record by ID, returning `true` if a row was removed.
pub async fn delete_node(pool: &SqlitePool, id: &str) -> Result<bool> {
    let res = sqlx::query("DELETE FROM nodes WHERE id = ?1")
        .bind(id)
        .execute(pool)
        .await
        .with_context(|| format!("failed to delete node '{id}'"))?;
    Ok(res.rows_affected() > 0)
}
