// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::InspectionResult;
use reqwest::{header, redirect::Policy, Client, Method, Url};
use serde::{Deserialize, Serialize};
use std::{
    net::{IpAddr, SocketAddr, ToSocketAddrs},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const MAX_RESPONSE_BYTES: usize = 128 * 1024;
static DNS_CALLS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

fn domain(url: &Url) -> bool {
    let Some(url::Host::Domain(host)) = url.host() else {
        return false;
    };
    let labels: Vec<_> = host.split('.').collect();
    let tld = labels.last().copied().unwrap_or("");
    labels.len() >= 2
        && labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && label
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
                && label.as_bytes()[0].is_ascii_alphanumeric()
                && label.as_bytes()[label.len() - 1].is_ascii_alphanumeric()
        })
        && tld.len() >= 2
        && tld.as_bytes()[0].is_ascii_lowercase()
        && ![
            "local",
            "localhost",
            "internal",
            "invalid",
            "test",
            "example",
            "onion",
        ]
        .contains(&tld)
        && !host.ends_with(".home.arpa")
}

pub fn valid_origin(value: &str) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };
    value.len() <= 253
        && url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.origin().ascii_serialization() == value
        && domain(&url)
}

// A deny policy over IANA special-use ranges; connection/TLS/DNS handling stays in reqwest/tokio.
fn public_address(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(value) => {
            let [a, b, c, _] = value.octets();
            !(a == 0
                || a == 10
                || a == 127
                || a >= 224
                || (a == 100 && (64..=127).contains(&b))
                || (a == 169 && b == 254)
                || (a == 172 && (16..=31).contains(&b))
                || (a == 192
                    && (b == 168 || (b == 0 && (c == 0 || c == 2)) || (b == 88 && c == 99)))
                || (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
                || (a == 203 && b == 0 && c == 113))
        }
        IpAddr::V6(value) => {
            let words = value.segments();
            words[0] & 0xe000 == 0x2000
                && !(words[0] == 0x2001 && (words[1] <= 0x01ff || words[1] == 0x0db8))
                && words[0] != 0x2002
                && !(words[0] == 0x3fff && words[1] <= 0x0fff)
        }
    }
}

fn get_method() -> String {
    "GET".into()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HttpRequest {
    pub url: String,
    #[serde(default = "get_method")]
    pub method: String,
    pub body: Option<String>,
}

impl HttpRequest {
    pub fn validate(&self, origins: &[String]) -> InspectionResult<()> {
        validate_request(self, origins).map(|_| ())
    }
}

fn validate_request(request: &HttpRequest, origins: &[String]) -> InspectionResult<Url> {
    if request.url.len() > 4096
        || request.url.chars().any(char::is_control)
        || request.url.trim() != request.url
        || !["GET", "POST"].contains(&request.method.as_str())
        || (request.method == "GET" && request.body.is_some())
        || request.body.as_ref().is_some_and(|body| body.len() > 65536)
    {
        return Err("INVALID_PARAMS");
    }
    let url = Url::parse(&request.url).map_err(|_| "INVALID_PARAMS")?;
    let origin = url.origin().ascii_serialization();
    if !valid_origin(&origin)
        || !origins.contains(&origin)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("NETWORK_DENIED");
    }
    Ok(url)
}

pub struct ResolvedRequest {
    url: Url,
    request: HttpRequest,
    addresses: Vec<SocketAddr>,
}

impl ResolvedRequest {
    pub fn origin(&self) -> String {
        self.url.origin().ascii_serialization()
    }
}

pub async fn resolve(
    request: HttpRequest,
    origins: &[String],
) -> InspectionResult<ResolvedRequest> {
    let url = validate_request(&request, origins)?;
    let host = url.host_str().ok_or("NETWORK_DENIED")?.to_owned();
    let permit = DNS_CALLS.try_acquire().map_err(|_| "MINIAPP_BUSY")?;
    // The OS resolver cannot be force-cancelled. Keep its slot until it actually
    // returns, even if the caller closes or its deadline expires.
    let lookup = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        (host.as_str(), 443)
            .to_socket_addrs()
            .map(|addresses| addresses.take(33).collect::<Vec<_>>())
            .map_err(|_| "NETWORK_FAILED")
    });
    let addresses = tokio::time::timeout(Duration::from_secs(2), lookup)
        .await
        .map_err(|_| "NETWORK_TIMEOUT")?
        .map_err(|_| "NETWORK_FAILED")??;
    if addresses.is_empty()
        || addresses.len() > 32
        || addresses
            .iter()
            .any(|address| !public_address(address.ip()))
    {
        return Err("NETWORK_DENIED");
    }
    Ok(ResolvedRequest {
        url,
        request,
        addresses,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
    pub content_type: Option<String>,
    pub source_date: Option<String>,
    pub fetched_at: u64,
}

pub async fn send(
    resolved: ResolvedRequest,
    authorization: Option<header::HeaderValue>,
) -> InspectionResult<HttpResponse> {
    let client = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(5))
        .pool_max_idle_per_host(0)
        .resolve_to_addrs(
            resolved.url.host_str().ok_or("NETWORK_DENIED")?,
            &resolved.addresses,
        )
        .build()
        .map_err(|_| "NETWORK_FAILED")?;
    send_with_client(&client, resolved.url, &resolved.request, authorization).await
}

async fn send_with_client(
    client: &Client,
    url: Url,
    request: &HttpRequest,
    authorization: Option<header::HeaderValue>,
) -> InspectionResult<HttpResponse> {
    let method = if request.method == "POST" {
        Method::POST
    } else {
        Method::GET
    };
    let mut outgoing = client
        .request(method, url)
        .header(header::ACCEPT, "application/json, text/plain;q=0.9");
    if let Some(authorization) = authorization {
        outgoing = outgoing.header(header::AUTHORIZATION, authorization);
    }
    if let Some(body) = &request.body {
        outgoing = outgoing
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.clone());
    }
    let mut response = outgoing.send().await.map_err(network_error)?;
    if response.status().is_redirection() {
        return Err("NETWORK_REDIRECT_DENIED");
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err("NETWORK_RESPONSE_LIMIT");
    }
    let header_value = |key| {
        response
            .headers()
            .get(key)
            .and_then(|value| value.to_str().ok())
            .filter(|value| value.len() <= 256)
            .map(str::to_owned)
    };
    let content_type = header_value(header::CONTENT_TYPE);
    let source_date = header_value(header::DATE);
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("NETWORK_RESPONSE_LIMIT");
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = String::from_utf8(bytes).map_err(|_| "NETWORK_INVALID_RESPONSE")?;
    Ok(HttpResponse {
        status,
        body,
        content_type,
        source_date,
        fetched_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "NETWORK_FAILED")?
            .as_millis() as u64,
    })
}

fn network_error(error: reqwest::Error) -> &'static str {
    if error.is_timeout() {
        "NETWORK_TIMEOUT"
    } else {
        "NETWORK_FAILED"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn server(response: Vec<u8>) -> (Url, tokio::task::JoinHandle<String>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let task = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut received = vec![0; 8192];
            let length = socket.read(&mut received).await.unwrap();
            if let Err(error) = socket.write_all(&response).await {
                assert!(matches!(
                    error.kind(),
                    std::io::ErrorKind::BrokenPipe | std::io::ErrorKind::ConnectionReset
                ));
            }
            String::from_utf8_lossy(&received[..length]).into_owned()
        });
        (
            Url::parse(&format!("http://{address}/quote")).unwrap(),
            task,
        )
    }

    #[tokio::test]
    async fn user_given_an_authorized_bearer_when_connecting_then_only_the_native_header_reaches_the_selected_service(
    ) {
        let (url, server) =
            server(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".to_vec())
                .await;
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        let request = HttpRequest {
            url: url.to_string(),
            method: "GET".into(),
            body: None,
        };
        let mut authorization = header::HeaderValue::from_static("Bearer fixture-token");
        authorization.set_sensitive(true);
        let response = send_with_client(&client, url, &request, Some(authorization))
            .await
            .unwrap();
        assert_eq!(response.body, "ok");
        let received = server.await.unwrap();
        assert!(received
            .to_ascii_lowercase()
            .contains("authorization: bearer fixture-token\r\n"));
        assert!(!serde_json::to_string(&response)
            .unwrap()
            .contains("fixture-token"));
    }

    #[tokio::test]
    async fn user_given_a_chunked_response_without_a_size_header_when_the_body_exceeds_the_limit_then_download_stops(
    ) {
        let mut response =
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n20001\r\n"
                .to_vec();
        response.extend(vec![b'a'; MAX_RESPONSE_BYTES + 1]);
        response.extend(b"\r\n0\r\n\r\n");
        let (url, server) = server(response).await;
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        let request = HttpRequest {
            url: url.to_string(),
            method: "GET".into(),
            body: None,
        };
        assert_eq!(
            send_with_client(&client, url, &request, None)
                .await
                .unwrap_err(),
            "NETWORK_RESPONSE_LIMIT"
        );
        server.await.unwrap();
    }

    #[tokio::test]
    async fn user_given_a_stalled_service_when_the_deadline_expires_then_receives_timeout_and_the_socket_is_released(
    ) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut bytes = [0; 4096];
            socket.read(&mut bytes).await.unwrap();
            tokio::time::timeout(Duration::from_secs(5), socket.read(&mut bytes))
                .await
                .unwrap()
                .unwrap()
        });
        let client = Client::builder()
            .no_proxy()
            .pool_max_idle_per_host(0)
            .timeout(Duration::from_secs(1))
            .build()
            .unwrap();
        let request = HttpRequest {
            url: url.to_string(),
            method: "GET".into(),
            body: None,
        };
        assert_eq!(
            send_with_client(&client, url, &request, None)
                .await
                .unwrap_err(),
            "NETWORK_TIMEOUT"
        );
        drop(client);
        assert_eq!(server.await.unwrap(), 0);
    }

    #[tokio::test]
    async fn user_given_an_http_response_when_receiving_it_then_keeps_status_source_timestamp_and_bounded_text_without_forwarding_cookies(
    ) {
        let (url,server) = server(b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 13\r\nContent-Type: application/json\r\nDate: Tue, 10 Nov 2026 04:00:00 GMT\r\nSet-Cookie: private=value\r\nConnection: close\r\n\r\n{\"retry\":60}\n".to_vec()).await;
        // The production resolver only admits public HTTPS; a loopback transport is used solely at this system boundary.
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        let request = HttpRequest {
            url: url.to_string(),
            method: "GET".into(),
            body: None,
        };
        let result = send_with_client(&client, url, &request, None)
            .await
            .unwrap();
        assert_eq!(result.status, 429);
        assert_eq!(result.body, "{\"retry\":60}\n");
        assert_eq!(result.content_type.as_deref(), Some("application/json"));
        assert_eq!(
            result.source_date.as_deref(),
            Some("Tue, 10 Nov 2026 04:00:00 GMT")
        );
        assert!(result.fetched_at > 0);
        let sent = server.await.unwrap().to_lowercase();
        assert!(!sent.contains("authorization:"));
        assert!(!sent.contains("cookie:"));
    }

    #[tokio::test]
    async fn user_given_redirects_oversized_or_invalid_responses_when_requesting_then_receives_a_stable_error(
    ) {
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        for (response,error) in [
            (b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/private\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),"NETWORK_REDIRECT_DENIED"),
            (b"HTTP/1.1 200 OK\r\nContent-Length: 131073\r\nConnection: close\r\n\r\n".to_vec(),"NETWORK_RESPONSE_LIMIT"),
            (b"HTTP/1.1 200 OK\r\nContent-Length: 1\r\nConnection: close\r\n\r\n\xff".to_vec(),"NETWORK_INVALID_RESPONSE"),
        ] {
            let (url,server) = server(response).await;
            let request = HttpRequest{url:url.to_string(),method:"GET".into(),body:None};
            assert_eq!(send_with_client(&client,url,&request,None).await.unwrap_err(),error);
            server.await.unwrap();
        }
    }
    #[test]
    fn user_given_external_api_origins_when_reviewing_then_only_exact_canonical_public_https_names_are_accepted(
    ) {
        assert!(valid_origin("https://api.example.com"));
        for origin in [
            "https://*.example.com",
            "http://api.example.com",
            "https://api.example.com/",
            "https://user:pass@api.example.com",
            "https://localhost",
            "https://127.0.0.1",
            "https://[::1]",
            "https://api.example.com:8443",
            "https://API.example.com",
            "https://api.example.com/path",
            "https://api.local",
            "https://api.example.com.",
        ] {
            assert!(!valid_origin(origin), "{origin}");
        }
    }
    #[test]
    fn user_given_dns_answers_when_any_address_is_private_or_reserved_then_no_connection_is_permitted(
    ) {
        for address in [
            "127.0.0.1",
            "0.0.0.0",
            "10.0.0.1",
            "100.64.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "192.168.1.1",
            "192.0.2.1",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::ffff:8.8.8.8",
            "fc00::1",
            "fe80::1",
            "2001:db8::1",
            "2001::1",
            "2002:0808:0808::1",
            "3fff::1",
        ] {
            assert!(!public_address(address.parse().unwrap()), "{address}");
        }
        for address in [
            "8.8.8.8",
            "1.1.1.1",
            "2606:4700:4700::1111",
            "2001:4860:4860::8888",
        ] {
            assert!(public_address(address.parse().unwrap()), "{address}");
        }
    }
    #[test]
    fn user_given_an_approved_origin_when_preparing_requests_then_body_methods_and_origin_cannot_escape_the_contract(
    ) {
        let origins = vec!["https://api.example.com".to_owned()];
        let request = |url: &str, method: &str, body: Option<String>| HttpRequest {
            url: url.into(),
            method: method.into(),
            body,
        };
        assert!(validate_request(
            &request("https://api.example.com/quote?symbol=ABC", "GET", None),
            &origins
        )
        .is_ok());
        assert!(validate_request(
            &request("https://api.example.com/query", "POST", Some("{}".into())),
            &origins
        )
        .is_ok());
        for invalid in [
            request("https://api.example.com.evil.test/", "GET", None),
            request("https://api.example.com/", "DELETE", None),
            request("https://api.example.com/", "GET", Some("body".into())),
            request("https://api.example.com/", "POST", Some("x".repeat(65537))),
            request("https://api.example.com/#fragment", "GET", None),
        ] {
            assert!(validate_request(&invalid, &origins).is_err());
        }
    }
}
