use super::*;

#[tokio::test]
async fn peer_challenge_rejects_impostor_before_any_credentials_are_sent() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let task = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            request.push(stream.read_u8().await.unwrap());
        }
        assert!(!String::from_utf8_lossy(&request).contains("Authorization"));
        stream
            .write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: 64\r\n\r\n{}",
                    "0".repeat(64)
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let mut next = [0u8; 1];
        assert_eq!(stream.read(&mut next).await.unwrap(), 0);
    });
    let mut stream = TcpStream::connect(address).await.unwrap();
    assert!(verify_peer(&mut stream, &"secret".repeat(12))
        .await
        .is_err());
    drop(stream);
    task.await.unwrap();
}

#[tokio::test]
async fn authenticated_socket_remains_available_for_http_and_websocket_bytes() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let key = "fixture-execution-key";
    let task = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            request.push(stream.read_u8().await.unwrap());
        }
        let text = String::from_utf8(request).unwrap();
        let nonce = text
            .split("nonce=")
            .nth(1)
            .unwrap()
            .split(' ')
            .next()
            .unwrap();
        let proof = peer_proof(key, nonce);
        stream
            .write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: 64\r\n\r\n{proof}").as_bytes())
            .await
            .unwrap();
        let mut data = [0u8; 4];
        stream.read_exact(&mut data).await.unwrap();
        stream.write_all(&data).await.unwrap();
    });
    let mut stream = TcpStream::connect(address).await.unwrap();
    verify_peer(&mut stream, key).await.unwrap();
    stream.write_all(b"data").await.unwrap();
    let mut echoed = [0u8; 4];
    stream.read_exact(&mut echoed).await.unwrap();
    assert_eq!(&echoed, b"data");
    task.await.unwrap();
}
