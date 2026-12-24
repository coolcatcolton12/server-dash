//! Lightweight Minecraft Java Edition Server List Ping (SLP) client for local servers.

use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const PING_TIMEOUT: Duration = Duration::from_millis(500);
const MAX_JSON_BYTES: i32 = 1024 * 1024;
const PROTOCOL_VERSION: i32 = 767;

/// Player counts and version label returned by a local Minecraft status ping.
#[derive(Debug, Clone)]
pub struct McPingInfo {
    pub players_online: u32,
    pub max_players: u32,
    pub version_name: Option<String>,
}

/// Perform a Minecraft Java Server List Ping against `127.0.0.1:{port}` with a 500ms timeout.
pub async fn ping_local_mc(port: u16) -> Option<McPingInfo> {
    tokio::time::timeout(PING_TIMEOUT, ping_inner(port))
        .await
        .ok()
        .flatten()
}

async fn ping_inner(port: u16) -> Option<McPingInfo> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.ok()?;

    let mut handshake_payload = Vec::with_capacity(24);
    write_varint(&mut handshake_payload, 0x00);
    write_varint(&mut handshake_payload, PROTOCOL_VERSION);
    let host = b"127.0.0.1";
    write_varint(&mut handshake_payload, host.len() as i32);
    handshake_payload.extend_from_slice(host);
    handshake_payload.extend_from_slice(&port.to_be_bytes());
    write_varint(&mut handshake_payload, 1);

    let mut outbound = Vec::with_capacity(handshake_payload.len() + 8);
    write_varint(&mut outbound, handshake_payload.len() as i32);
    outbound.extend_from_slice(&handshake_payload);
    // Status Request packet: length=1, id=0x00
    outbound.extend_from_slice(&[0x01, 0x00]);

    stream.write_all(&outbound).await.ok()?;
    stream.flush().await.ok()?;

    let pkt_len = read_varint(&mut stream).await?;
    if pkt_len <= 0 || pkt_len > MAX_JSON_BYTES + 16 {
        return None;
    }

    let pkt_id = read_varint(&mut stream).await?;
    if pkt_id != 0x00 {
        return None;
    }

    let json_len = read_varint(&mut stream).await?;
    if json_len <= 0 || json_len > MAX_JSON_BYTES {
        return None;
    }

    let mut json_buf = vec![0u8; json_len as usize];
    stream.read_exact(&mut json_buf).await.ok()?;

    let val: serde_json::Value = serde_json::from_slice(&json_buf).ok()?;
    let players = val.get("players")?;
    let players_online = u32::try_from(players.get("online")?.as_u64()?).ok()?;
    let max_players = u32::try_from(players.get("max")?.as_u64()?).ok()?;
    let version_name = val
        .get("version")
        .and_then(|v| v.get("name"))
        .and_then(|n| n.as_str())
        .map(|s| s.to_string());

    Some(McPingInfo {
        players_online,
        max_players,
        version_name,
    })
}

fn write_varint(buf: &mut Vec<u8>, value: i32) {
    let mut u = value as u32;
    loop {
        let mut byte = (u & 0x7F) as u8;
        u >>= 7;
        if u != 0 {
            byte |= 0x80;
        }
        buf.push(byte);
        if u == 0 {
            break;
        }
    }
}

async fn read_varint<R: AsyncRead + Unpin>(reader: &mut R) -> Option<i32> {
    let mut num_read = 0u32;
    let mut result = 0i32;
    loop {
        let mut byte = [0u8; 1];
        reader.read_exact(&mut byte).await.ok()?;
        let b = byte[0];
        result |= ((b & 0x7F) as i32) << (7 * num_read);
        num_read += 1;
        if num_read > 5 {
            return None;
        }
        if (b & 0x80) == 0 {
            break;
        }
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn parses_valid_slp_response() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        let server_task = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let hs_len = read_varint(&mut sock).await.unwrap();
            let mut hs_buf = vec![0u8; hs_len as usize];
            sock.read_exact(&mut hs_buf).await.unwrap();
            let mut req_buf = [0u8; 2];
            sock.read_exact(&mut req_buf).await.unwrap();
            assert_eq!(req_buf, [0x01, 0x00]);

            let json = br#"{"version":{"name":"Paper 1.21.4","protocol":767},"players":{"max":40,"online":3}}"#;
            let mut body = Vec::new();
            write_varint(&mut body, 0x00);
            write_varint(&mut body, json.len() as i32);
            body.extend_from_slice(json);

            let mut frame = Vec::new();
            write_varint(&mut frame, body.len() as i32);
            frame.extend_from_slice(&body);
            sock.write_all(&frame).await.unwrap();
        });

        let info = ping_local_mc(port).await.expect("expected valid ping");
        assert_eq!(info.players_online, 3);
        assert_eq!(info.max_players, 40);
        assert_eq!(info.version_name.as_deref(), Some("Paper 1.21.4"));
        server_task.await.unwrap();
    }

    #[tokio::test]
    async fn returns_none_on_non_mc_protocol() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        let server_task = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let _ = sock.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n").await;
        });

        assert!(ping_local_mc(port).await.is_none());
        server_task.await.unwrap();
    }
}
