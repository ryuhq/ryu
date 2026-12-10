//! Tests for [`super::export`].

use rsa::pkcs8::DecodePublicKey;

use super::tests::actor;
use super::*;
use crate::vault::rsa_ops_tests::OldRsaFixture;

/// Wrap `material` for import as a BYOK caller does: an ephemeral AES-256 key
/// under the wrapping key (RSA-OAEP-SHA256), then the material under AES-KWP.
fn wrap_for_import(wrapping_key_pem: &str, material: &[u8]) -> String {
    let public = RsaPublicKey::from_public_key_pem(wrapping_key_pem).unwrap();
    let ephemeral = random_bytes(32);
    let mut blob = rsa_ops::oaep_sha256_encrypt(&public, &ephemeral).unwrap();
    blob.extend(kwp_wrap(&ephemeral, material).unwrap());
    B64.encode(blob)
}

#[tokio::test]
async fn export_and_backup_are_gated_and_round_trip() {
    let store = PluginSecretStore::in_memory().unwrap();
    store
        .transit_create("bk", TransitKeyType::Aes256Gcm96, &actor())
        .await
        .unwrap();
    let plain = B64.encode(b"backup me");
    let ciphertext = store
        .transit_encrypt("bk", &plain, None, &actor())
        .await
        .unwrap();
    assert!(store
        .transit_export("bk", TransitExportKind::EncryptionKey, None, &actor())
        .await
        .is_err());
    assert!(store.transit_backup("bk", &actor()).await.is_err());
    store
        .transit_update_config(
            "bk",
            &TransitConfigUpdate {
                exportable: Some(true),
                allow_plaintext_backup: Some(true),
                ..TransitConfigUpdate::default()
            },
            &actor(),
        )
        .await
        .unwrap();
    // One-way switches.
    assert!(store
        .transit_update_config(
            "bk",
            &TransitConfigUpdate {
                exportable: Some(false),
                ..TransitConfigUpdate::default()
            },
            &actor(),
        )
        .await
        .is_err());
    let export = store
        .transit_export("bk", TransitExportKind::EncryptionKey, Some(1), &actor())
        .await
        .unwrap();
    let raw = B64.decode(&export.keys["1"]).unwrap();
    // The exported key decrypts the transit ciphertext locally.
    let (_, blob) = decode(&ciphertext).unwrap();
    let local = aead_decrypt(TransitKeyType::Aes256Gcm96, &raw, &blob, b"").unwrap();
    assert_eq!(B64.encode(local), plain);
    assert!(store
        .transit_export("bk", TransitExportKind::SigningKey, None, &actor())
        .await
        .is_err());

    let backup = store.transit_backup("bk", &actor()).await.unwrap();
    assert!(store
        .transit_restore(&backup, None, false, &actor())
        .await
        .is_err());
    let restored = store
        .transit_restore(&backup, Some("bk-copy"), false, &actor())
        .await
        .unwrap();
    assert!(restored.exportable && restored.allow_plaintext_backup);
    // Forced replacement honours deletion protection.
    assert!(store
        .transit_restore(&backup, None, true, &actor())
        .await
        .is_err());
    assert_eq!(
        store
            .transit_decrypt("bk-copy", &ciphertext, None, &actor())
            .await
            .unwrap(),
        plain
    );
}

#[tokio::test]
async fn byok_import_unwraps_material_the_caller_can_reproduce() {
    let store = PluginSecretStore::in_memory().unwrap();
    let pem = store.transit_wrapping_key().await.unwrap();
    assert_eq!(store.transit_wrapping_key().await.unwrap(), pem);
    assert!(store.transit_list().await.unwrap().is_empty());
    let wrap = |material: &[u8]| wrap_for_import(&pem, material);
    let material = random_bytes(32);
    let info = store
        .transit_import(
            "byok",
            TransitKeyType::Aes256Gcm96,
            &wrap(&material),
            &TransitKeyOptions::default(),
            &actor(),
        )
        .await
        .unwrap();
    assert!(info.imported);
    let plain = B64.encode(b"customer data");
    let ciphertext = store
        .transit_encrypt("byok", &plain, None, &actor())
        .await
        .unwrap();
    let (_, blob) = decode(&ciphertext).unwrap();
    let local = aead_decrypt(TransitKeyType::Aes256Gcm96, &material, &blob, b"").unwrap();
    assert_eq!(B64.encode(local), plain);

    // A new imported version becomes the latest.
    let info = store
        .transit_import_version("byok", &wrap(&random_bytes(32)), &actor())
        .await
        .unwrap();
    assert_eq!(info.latest_version, 2);
    // Wrong-size material and garbage are rejected.
    assert!(store
        .transit_import_version("byok", &wrap(&random_bytes(16)), &actor())
        .await
        .is_err());
    assert!(store
        .transit_import(
            "junk",
            TransitKeyType::Aes256Gcm96,
            &B64.encode(random_bytes(600)),
            &TransitKeyOptions::default(),
            &actor(),
        )
        .await
        .is_err());
    // Ed25519 accepts a PKCS#8 seed.
    let seed: [u8; 32] = random_bytes(32).try_into().unwrap();
    let mut pkcs8 = ED25519_PKCS8_PREFIX.to_vec();
    pkcs8.extend(seed);
    let info = store
        .transit_import(
            "signer",
            TransitKeyType::Ed25519,
            &wrap(&pkcs8),
            &TransitKeyOptions::default(),
            &actor(),
        )
        .await
        .unwrap();
    let expected = ed25519_dalek::SigningKey::from_bytes(&seed);
    assert_eq!(
        info.public_keys[0].1,
        B64.encode(expected.verifying_key().to_bytes())
    );
}

/// RFC 7468 text of a PKCS#8 private key: base64 in 64-column lines.
fn pkcs8_pem(der: &[u8]) -> String {
    let body = B64.encode(der);
    let lines: Vec<&str> = body
        .as_bytes()
        .chunks(64)
        .map(|line| std::str::from_utf8(line).unwrap())
        .collect();
    let label = "PRIVATE KEY";
    format!(
        "-----BEGIN {label}-----\n{}\n-----END {label}-----\n",
        lines.join("\n")
    )
}

#[tokio::test]
async fn an_rsa_key_from_rsa_0_9_keeps_its_stored_form_and_its_outputs() {
    let old = OldRsaFixture::load();
    let kind = TransitKeyType::Rsa2048;
    // The stored form is canonical: importing it again changes no byte, and
    // the public key and the exported PEM are what rsa 0.9 derived from it.
    assert_eq!(
        normalize_import(kind, old.pkcs8_der.clone()).unwrap(),
        old.pkcs8_der
    );
    assert_eq!(
        public_key_of(kind, &old.pkcs8_der).unwrap().as_deref(),
        Some(old.spki_pem.as_str())
    );
    assert_eq!(
        private_pem(kind, &old.pkcs8_der).unwrap(),
        pkcs8_pem(&old.pkcs8_der)
    );
    assert!(public_key_of(TransitKeyType::Rsa4096, &old.pkcs8_der).is_err());

    let store = PluginSecretStore::in_memory().unwrap();
    let pem = store.transit_wrapping_key().await.unwrap();
    store
        .transit_import(
            "old-rsa",
            kind,
            &wrap_for_import(&pem, &old.pkcs8_der),
            &TransitKeyOptions::default(),
            &actor(),
        )
        .await
        .unwrap();
    // A ciphertext rsa 0.9 produced decrypts through the engine.
    assert_eq!(
        store
            .transit_decrypt(
                "old-rsa",
                &encode(1, &old.oaep_sha256_ciphertext),
                None,
                &actor()
            )
            .await
            .unwrap(),
        B64.encode(&old.plaintext)
    );
    let message = B64.encode(&old.message);
    let options = |algorithm: &str| TransitOpOptions {
        signature_algorithm: Some(algorithm.into()),
        ..TransitOpOptions::default()
    };
    // Signatures rsa 0.9 produced verify, each under its own algorithm only.
    for (algorithm, signature, other) in [
        ("pss", &old.pss_sha256_signature, "pkcs1v15"),
        ("pkcs1v15", &old.pkcs1v15_sha256_signature, "pss"),
    ] {
        let signature = encode(1, signature);
        assert!(store
            .transit_verify_with(
                "old-rsa",
                &message,
                &signature,
                &options(algorithm),
                &actor()
            )
            .await
            .unwrap());
        assert!(!store
            .transit_verify_with("old-rsa", &message, &signature, &options(other), &actor())
            .await
            .unwrap());
    }
    // PSS is the default algorithm.
    assert!(store
        .transit_verify(
            "old-rsa",
            &message,
            &encode(1, &old.pss_sha256_signature),
            &actor()
        )
        .await
        .unwrap());
    // PKCS#1 v1.5 is deterministic: the engine signs the bytes rsa 0.9 signed.
    assert_eq!(
        store
            .transit_sign_with("old-rsa", &message, &options("pkcs1v15"), &actor())
            .await
            .unwrap(),
        encode(1, &old.pkcs1v15_sha256_signature)
    );
}
