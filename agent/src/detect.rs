//! Automatic detection of Minecraft server metadata (loader, version, port, player cap, RAM).

use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::time::SystemTime;

/// Metadata heuristically detected from a server's launch configuration and working directory.
#[derive(Debug, Clone, Default)]
pub struct DetectedMetadata {
    pub loader: Option<String>,
    pub version: Option<String>,
    pub port: Option<u16>,
    pub max_players: Option<u32>,
    pub ram_min_mb: Option<u64>,
    pub ram_max_mb: Option<u64>,
}

/// Inspect `working_dir`, `executable`, and `args` to infer server loader, version, port,
/// max players, and JVM min/max memory bounds.
pub fn detect_server_metadata(
    working_dir: &Path,
    executable: &str,
    args: &[String],
) -> DetectedMetadata {
    let mut meta = DetectedMetadata::default();

    let (prop_port, prop_max_players) = parse_server_properties(&working_dir.join("server.properties"));
    let (toml_port, toml_max_players) = parse_server_toml(&working_dir.join("server.toml"));
    meta.port = prop_port.or(toml_port);
    meta.max_players = prop_max_players.or(toml_max_players);

    let expanded_tokens = expand_args(working_dir, args);
    for tok in &expanded_tokens {
        if let Some(mb) = parse_jvm_mem_mb(tok, "-Xms") {
            meta.ram_min_mb = Some(mb);
        } else if let Some(mb) = parse_jvm_mem_mb(tok, "-Xmx") {
            meta.ram_max_mb = Some(mb);
        }
    }

    let root_files = list_root_filenames_lower(working_dir);
    meta.loader = detect_loader(working_dir, executable, &expanded_tokens, &root_files);
    meta.version = detect_version(working_dir, &expanded_tokens);

    meta
}

fn expand_args(working_dir: &Path, args: &[String]) -> Vec<String> {
    let mut out = Vec::with_capacity(args.len());
    for arg in args {
        out.push(arg.clone());
        if let Some(rel) = arg.strip_prefix('@') {
            let trimmed_rel = rel.trim();
            if trimmed_rel.is_empty() {
                continue;
            }
            let argfile_path = working_dir.join(trimmed_rel);
            if let Ok(content) = std::fs::read_to_string(&argfile_path) {
                for line in content.lines() {
                    let trimmed = line.trim_start();
                    if trimmed.is_empty() || trimmed.starts_with('#') {
                        continue;
                    }
                    for tok in trimmed.split_whitespace() {
                        let clean = tok.trim_matches('"');
                        if !clean.is_empty() {
                            out.push(clean.to_string());
                        }
                    }
                }
            }
        }
    }
    out
}

fn parse_jvm_mem_mb(token: &str, prefix: &str) -> Option<u64> {
    let rest = token.strip_prefix(prefix)?;
    if rest.is_empty() {
        return None;
    }
    let last = rest.chars().last()?;
    if last.is_ascii_digit() {
        let bytes = rest.parse::<u64>().ok()?;
        Some(bytes / (1024 * 1024))
    } else {
        let num_str = &rest[..rest.len() - last.len_utf8()];
        let n = num_str.parse::<u64>().ok()?;
        match last {
            'k' | 'K' => Some(n / 1024),
            'm' | 'M' => Some(n),
            'g' | 'G' => Some(n.saturating_mul(1024)),
            _ => None,
        }
    }
}

fn parse_server_properties(path: &Path) -> (Option<u16>, Option<u32>) {
    let Ok(content) = std::fs::read_to_string(path) else {
        return (None, None);
    };
    let mut port = None;
    let mut max_players = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('!') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        match key {
            "server-port" => {
                if let Ok(p) = val.parse::<u16>() {
                    port = Some(p);
                }
            }
            "max-players" => {
                if let Ok(m) = val.parse::<u32>() {
                    max_players = Some(m);
                }
            }
            _ => {}
        }
    }

    (port, max_players)
}

fn parse_server_toml(path: &Path) -> (Option<u16>, Option<u32>) {
    let Ok(content) = std::fs::read_to_string(path) else {
        return (None, None);
    };
    let mut port = None;
    let mut max_players = None;

    if let Ok(val) = toml::from_str::<toml::Value>(&content) {
        if let Some(p) = val.get("port").and_then(|v| v.as_integer()) {
            if let Ok(parsed) = u16::try_from(p) {
                port = Some(parsed);
            }
        }
        if let Some(m) = val.get("max_players").and_then(|v| v.as_integer()) {
            if let Ok(parsed) = u32::try_from(m) {
                max_players = Some(parsed);
            }
        }
        if let Some(table) = val.as_table() {
            for (_, v) in table {
                if port.is_none() {
                    if let Some(p) = v.get("port").and_then(|p| p.as_integer()) {
                        if let Ok(parsed) = u16::try_from(p) {
                            port = Some(parsed);
                        }
                    }
                }
                if max_players.is_none() {
                    if let Some(m) = v.get("max_players").and_then(|m| m.as_integer()) {
                        if let Ok(parsed) = u32::try_from(m) {
                            max_players = Some(parsed);
                        }
                    }
                }
            }
        }
    }

    if port.is_none() || max_players.is_none() {
        for raw_line in content.lines() {
            let line = raw_line.split('#').next().unwrap_or("").trim();
            if let Some((k, v)) = line.split_once('=') {
                match k.trim() {
                    "port" if port.is_none() => {
                        if let Ok(parsed) = v.trim().parse::<u16>() {
                            port = Some(parsed);
                        }
                    }
                    "max_players" if max_players.is_none() => {
                        if let Ok(parsed) = v.trim().parse::<u32>() {
                            max_players = Some(parsed);
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    (port, max_players)
}

fn list_root_filenames_lower(working_dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(working_dir) else {
        return Vec::new();
    };
    entries
        .filter_map(|res| res.ok())
        .filter(|entry| entry.file_type().map(|ft| !ft.is_dir()).unwrap_or(false))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .map(|name| name.to_ascii_lowercase())
        .collect()
}

fn filename_lower(token: &str) -> &str {
    token
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(token)
}

fn matches_prefixed_jar(name_lower: &str, prefix: &str) -> bool {
    name_lower.starts_with(prefix) && name_lower.ends_with(".jar")
}

fn token_matches_prefixed_jar(tokens: &[String], prefix: &str) -> bool {
    tokens.iter().any(|t| {
        let f = filename_lower(t).to_ascii_lowercase();
        matches_prefixed_jar(&f, prefix)
    })
}

fn root_matches_prefixed_jar(root_files: &[String], prefix: &str) -> bool {
    root_files
        .iter()
        .any(|name| matches_prefixed_jar(name, prefix))
}

fn tokens_contain_subpath(tokens: &[String], subpath_lower: &str) -> bool {
    tokens.iter().any(|t| {
        t.replace('\\', "/")
            .to_ascii_lowercase()
            .contains(subpath_lower)
    })
}

fn detect_loader(
    working_dir: &Path,
    executable: &str,
    tokens: &[String],
    root_files: &[String],
) -> Option<String> {
    if executable.to_ascii_lowercase().contains("horizon")
        || working_dir.join("horizon-server").exists()
        || working_dir.join("horizon-server.exe").exists()
    {
        return Some("horizon".to_string());
    }

    if working_dir.join(".fabric").exists()
        || token_matches_prefixed_jar(tokens, "fabric")
        || root_matches_prefixed_jar(root_files, "fabric")
    {
        return Some("fabric".to_string());
    }

    if tokens_contain_subpath(tokens, "libraries/net/neoforged/neoforge")
        || working_dir
            .join("libraries/net/neoforged/neoforge")
            .exists()
    {
        return Some("neoforge".to_string());
    }

    if tokens_contain_subpath(tokens, "libraries/net/minecraftforge/forge")
        || working_dir
            .join("libraries/net/minecraftforge/forge")
            .exists()
    {
        return Some("forge".to_string());
    }

    if working_dir.join("config/paper-global.yml").exists()
        || root_matches_prefixed_jar(root_files, "paper")
        || token_matches_prefixed_jar(tokens, "paper")
    {
        return Some("paper".to_string());
    }

    if working_dir.join("purpur.yml").exists()
        || root_matches_prefixed_jar(root_files, "purpur")
        || token_matches_prefixed_jar(tokens, "purpur")
    {
        return Some("purpur".to_string());
    }

    if working_dir.join("server.jar").exists() && working_dir.join("versions").is_dir() {
        return Some("vanilla".to_string());
    }

    None
}

fn is_version_prefix_dir(name: &str) -> bool {
    let mut parts = name.split('.');
    let Some(first) = parts.next() else {
        return false;
    };
    let Some(second) = parts.next() else {
        return false;
    };
    !first.is_empty()
        && first.bytes().all(|b| b.is_ascii_digit())
        && second.bytes().next().is_some_and(|b| b.is_ascii_digit())
}

fn detect_version(working_dir: &Path, tokens: &[String]) -> Option<String> {
    if let Some(v) = detect_version_from_versions_dir(&working_dir.join("versions")) {
        return Some(v);
    }
    if let Some(v) = detect_forge_version(working_dir, tokens) {
        return Some(v);
    }
    if let Some(v) = detect_neoforge_version(working_dir, tokens) {
        return Some(v);
    }
    if let Some(v) = detect_version_history(&working_dir.join("version_history.json")) {
        return Some(v);
    }
    if let Some(v) = detect_version_from_latest_log(&working_dir.join("logs/latest.log")) {
        return Some(v);
    }
    None
}

fn detect_version_from_versions_dir(versions_dir: &Path) -> Option<String> {
    let entries = std::fs::read_dir(versions_dir).ok()?;
    let mut best: Option<(SystemTime, String)> = None;

    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_dir() {
            continue;
        }
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if !is_version_prefix_dir(&name) {
            continue;
        }
        let mtime = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);

        let replace = match &best {
            None => true,
            Some((best_time, best_name)) => {
                (mtime, &name) > (*best_time, best_name)
            }
        };
        if replace {
            best = Some((mtime, name));
        }
    }

    best.map(|(_, name)| name)
}

fn extract_subpath_segment<'a>(token: &'a str, marker_lower: &str) -> Option<String> {
    let norm = token.replace('\\', "/");
    let lower = norm.to_ascii_lowercase();
    let idx = lower.find(marker_lower)?;
    let rest = &norm[idx + marker_lower.len()..];
    let seg = rest.split('/').next()?.trim();
    if seg.is_empty() {
        None
    } else {
        Some(seg.to_string())
    }
}

fn detect_forge_version(working_dir: &Path, tokens: &[String]) -> Option<String> {
    const MARKER: &str = "libraries/net/minecraftforge/forge/";
    for tok in tokens {
        if let Some(seg) = extract_subpath_segment(tok, MARKER) {
            if let Some((mc, _)) = seg.split_once('-') {
                if is_version_prefix_dir(mc) {
                    return Some(mc.to_string());
                }
            }
        }
    }

    let forge_dir = working_dir.join("libraries/net/minecraftforge/forge");
    let entries = std::fs::read_dir(&forge_dir).ok()?;
    let mut best: Option<(SystemTime, String)> = None;
    for entry in entries.flatten() {
        if !entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false) {
            continue;
        }
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Some((mc, _)) = name.split_once('-') else {
            continue;
        };
        if !is_version_prefix_dir(mc) {
            continue;
        }
        let mtime = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        let replace = match &best {
            None => true,
            Some((best_time, best_name)) => (mtime, mc) > (*best_time, best_name.as_str()),
        };
        if replace {
            best = Some((mtime, mc.to_string()));
        }
    }
    best.map(|(_, mc)| mc)
}

fn map_neoforge_version(nf: &str) -> Option<String> {
    let core = nf.split('-').next().unwrap_or(nf).trim();
    let parts: Vec<&str> = core.split('.').collect();
    if parts.len() < 2 {
        return None;
    }
    let major = parts[0].parse::<u32>().ok()?;
    if parts[1].is_empty() || !parts[1].bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }

    if major <= 25 {
        if parts[1] == "0" {
            Some(format!("1.{major}"))
        } else {
            Some(format!("1.{major}.{}", parts[1]))
        }
    } else if parts.len() >= 3
        && !parts[2].is_empty()
        && parts[2].bytes().all(|b| b.is_ascii_digit())
    {
        if parts[2] == "0" {
            Some(format!("{major}.{}", parts[1]))
        } else {
            Some(format!("{major}.{}.{}", parts[1], parts[2]))
        }
    } else {
        Some(format!("{major}.{}", parts[1]))
    }
}

fn detect_neoforge_version(working_dir: &Path, tokens: &[String]) -> Option<String> {
    const MARKER: &str = "libraries/net/neoforged/neoforge/";
    for tok in tokens {
        if let Some(seg) = extract_subpath_segment(tok, MARKER) {
            if let Some(ver) = map_neoforge_version(&seg) {
                return Some(ver);
            }
        }
    }

    let nf_dir = working_dir.join("libraries/net/neoforged/neoforge");
    let entries = std::fs::read_dir(&nf_dir).ok()?;
    let mut best: Option<(SystemTime, String)> = None;
    for entry in entries.flatten() {
        if !entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false) {
            continue;
        }
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Some(ver) = map_neoforge_version(&name) else {
            continue;
        };
        let mtime = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        let replace = match &best {
            None => true,
            Some((best_time, best_ver)) => (mtime, &ver) > (*best_time, best_ver),
        };
        if replace {
            best = Some((mtime, ver));
        }
    }
    best.map(|(_, ver)| ver)
}

fn detect_version_history(path: &Path) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    let val: serde_json::Value = serde_json::from_str(&content).ok()?;
    let raw = val.get("currentVersion")?.as_str()?.trim();
    if raw.is_empty() {
        return None;
    }
    if let Some(idx) = raw.find("(MC:") {
        let after = &raw[idx + 4..];
        let inner = after.split(')').next().unwrap_or("").trim();
        if !inner.is_empty() {
            return Some(inner.to_string());
        }
    }
    Some(raw.to_string())
}

pub(crate) fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            for next_c in chars.by_ref() {
                if ('@'..='~').contains(&next_c) {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn extract_log_version(line: &str) -> Option<String> {
    let clean = strip_ansi(line);
    let lower = clean.to_ascii_lowercase();
    let markers = [
        "starting minecraft server version ",
        "loading minecraft ",
    ];
    for marker in markers {
        if let Some(idx) = lower.find(marker) {
            let after = &clean[idx + marker.len()..];
            let token = after
                .split_whitespace()
                .next()
                .unwrap_or("")
                .trim_end_matches(|c: char| matches!(c, ',' | ';' | ')' | ']' | '\r'));
            if !token.is_empty() {
                return Some(token.to_string());
            }
        }
    }
    None
}

fn detect_version_from_latest_log(path: &Path) -> Option<String> {
    let file = File::open(path).ok()?;
    let mut reader = BufReader::new(file);
    let mut buf = Vec::new();
    let mut found = None;
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) => break,
            Ok(_) => {
                let line = String::from_utf8_lossy(&buf);
                if let Some(ver) = extract_log_version(&line) {
                    found = Some(ver);
                }
            }
            Err(_) => break,
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tempfile::TempDir;

    #[test]
    fn parses_jvm_ram_args_and_argfile_ignoring_comments() {
        let dir = TempDir::new().unwrap();
        std::fs::write(
            dir.path().join("user_jvm_args.txt"),
            "# -Xmx4G\n   # -Xms1G\n-Xms6000M\n-Xmx8G\n",
        )
        .unwrap();

        let args = vec![
            "-Xms2G".to_string(),
            "-Xmx2G".to_string(),
            "@user_jvm_args.txt".to_string(),
        ];
        let meta = detect_server_metadata(dir.path(), "java", &args);
        assert_eq!(meta.ram_min_mb, Some(6000));
        assert_eq!(meta.ram_max_mb, Some(8192));

        let direct_args = vec![
            "-Xms6000M".to_string(),
            "-Xmx6000M".to_string(),
            "-jar".to_string(),
            "server.jar".to_string(),
        ];
        let direct = detect_server_metadata(dir.path(), "java", &direct_args);
        assert_eq!(direct.ram_min_mb, Some(6000));
        assert_eq!(direct.ram_max_mb, Some(6000));
    }

    #[test]
    fn picks_most_recently_modified_modern_version_dir() {
        let dir = TempDir::new().unwrap();
        let versions = dir.path().join("versions");
        std::fs::create_dir_all(versions.join("26.2")).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        std::fs::create_dir_all(versions.join("26.4.1")).unwrap();
        std::fs::write(dir.path().join("server.jar"), b"").unwrap();

        let meta = detect_server_metadata(dir.path(), "java", &[]);
        assert_eq!(meta.loader.as_deref(), Some("vanilla"));
        assert_eq!(meta.version.as_deref(), Some("26.4.1"));

        // Re-create the older directory so its directory mtime is genuinely newer.
        std::fs::remove_dir_all(versions.join("26.2")).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        std::fs::create_dir_all(versions.join("26.2")).unwrap();
        let meta2 = detect_server_metadata(dir.path(), "java", &[]);
        assert_eq!(meta2.version.as_deref(), Some("26.2"));
    }

    #[test]
    fn detects_forge_from_args() {
        let dir = TempDir::new().unwrap();
        let args = vec![
            "@user_jvm_args.txt".to_string(),
            "@libraries/net/minecraftforge/forge/1.20.1-47.4.28/unix_args.txt".to_string(),
            "nogui".to_string(),
        ];
        let meta = detect_server_metadata(dir.path(), "java", &args);
        assert_eq!(meta.loader.as_deref(), Some("forge"));
        assert_eq!(meta.version.as_deref(), Some("1.20.1"));
    }

    #[test]
    fn detects_neoforge_legacy_and_modern_versions() {
        let dir = TempDir::new().unwrap();
        let legacy_args = vec![
            "@libraries/net/neoforged/neoforge/21.4.123/win_args.txt".to_string(),
        ];
        let legacy = detect_server_metadata(dir.path(), "java", &legacy_args);
        assert_eq!(legacy.loader.as_deref(), Some("neoforge"));
        assert_eq!(legacy.version.as_deref(), Some("1.21.4"));

        let modern_args = vec![
            "@libraries/net/neoforged/neoforge/26.4.1.12/unix_args.txt".to_string(),
        ];
        let modern = detect_server_metadata(dir.path(), "java", &modern_args);
        assert_eq!(modern.loader.as_deref(), Some("neoforge"));
        assert_eq!(modern.version.as_deref(), Some("26.4.1"));
    }

    #[test]
    fn parses_server_properties_port_and_max_players() {
        let dir = TempDir::new().unwrap();
        std::fs::write(
            dir.path().join("server.properties"),
            "# Minecraft server properties\n\nserver-port=25565\nmax-players=40\n",
        )
        .unwrap();

        let meta = detect_server_metadata(dir.path(), "java", &[]);
        assert_eq!(meta.port, Some(25565));
        assert_eq!(meta.max_players, Some(40));
    }

    #[test]
    fn falls_back_to_server_toml_and_logs() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("horizon-server"), b"").unwrap();
        std::fs::write(
            dir.path().join("server.toml"),
            "[server]\nport = 25570\nmax_players = 32\n",
        )
        .unwrap();
        std::fs::create_dir_all(dir.path().join("logs")).unwrap();
        std::fs::write(
            dir.path().join("logs/latest.log"),
            "[12:00:00] [main/INFO]: Loading Minecraft 26.4.1 with Fabric Loader 0.16.0\n",
        )
        .unwrap();

        let meta = detect_server_metadata(dir.path(), "./horizon-server", &[]);
        assert_eq!(meta.loader.as_deref(), Some("horizon"));
        assert_eq!(meta.port, Some(25570));
        assert_eq!(meta.max_players, Some(32));
        assert_eq!(meta.version.as_deref(), Some("26.4.1"));
    }
}
