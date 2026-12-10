//! Tests for [`super::rsa_ops`], and the `rsa` 0.9.10 fixture every vault
//! engine's format test reads.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use rsa::pkcs8::{DecodePrivateKey, EncodePrivateKey, EncodePublicKey, LineEnding};
use rsa::traits::PublicKeyParts;
use serde_json::Value;

use super::rsa_ops::{self, RsaPrivateKey, RsaPublicKey};

/// A throwaway RSA-2048 key and what `rsa` 0.9.10 produced from it with the
/// calls Core made before the move to `rsa` 0.10: the sealed form, the public
/// forms, one OAEP ciphertext, one signature per scheme, and one JWE. Stored
/// keys and outputs from earlier releases must keep loading, decrypting and
/// verifying, and deterministic outputs must stay byte-for-byte the same.
pub(crate) struct OldRsaFixture {
    /// The stored form (PKCS#8 DER).
    pub(crate) pkcs8_der: Vec<u8>,
    pub(crate) pkcs1_der: Vec<u8>,
    pub(crate) spki_pem: String,
    /// Big-endian, no leading zero.
    pub(crate) modulus: Vec<u8>,
    pub(crate) public_exponent: Vec<u8>,
    /// The identity-token kid: the first 16 hex digits of SHA-256 of the modulus.
    pub(crate) kid: String,
    pub(crate) message: Vec<u8>,
    pub(crate) plaintext: Vec<u8>,
    pub(crate) oaep_sha256_ciphertext: Vec<u8>,
    pub(crate) pss_sha256_signature: Vec<u8>,
    pub(crate) pkcs1v15_sha256_signature: Vec<u8>,
    pub(crate) pkcs1v15_sha512_signature: Vec<u8>,
    /// A compact JWE (`RSA-OAEP-256`, `A256GCM`) sealed to the key.
    pub(crate) jwe: String,
    pub(crate) jwe_plaintext: String,
}

impl OldRsaFixture {
    pub(crate) fn load() -> Self {
        let doc: Value =
            serde_json::from_str(include_str!("fixtures/rsa_0_9_10_test_only.json")).unwrap();
        assert_eq!(doc["madeBy"], "rsa 0.9.10");
        let text = |field: &str| doc[field].as_str().unwrap().to_owned();
        let bytes = |field: &str| B64.decode(text(field)).unwrap();
        Self {
            pkcs8_der: bytes("pkcs8Der"),
            pkcs1_der: bytes("pkcs1Der"),
            spki_pem: text("spkiPem"),
            modulus: bytes("modulus"),
            public_exponent: bytes("publicExponent"),
            kid: text("kid"),
            message: bytes("message"),
            plaintext: bytes("plaintext"),
            oaep_sha256_ciphertext: bytes("oaepSha256Ciphertext"),
            pss_sha256_signature: bytes("pssSha256Signature"),
            pkcs1v15_sha256_signature: bytes("pkcs1v15Sha256Signature"),
            pkcs1v15_sha512_signature: bytes("pkcs1v15Sha512Signature"),
            jwe: text("jwe"),
            jwe_plaintext: text("jwePlaintext"),
        }
    }

    pub(crate) fn key(&self) -> RsaPrivateKey {
        RsaPrivateKey::from_pkcs8_der(&self.pkcs8_der).unwrap()
    }
}

#[test]
fn a_key_stored_by_rsa_0_9_loads_and_encodes_to_the_same_bytes() {
    let old = OldRsaFixture::load();
    let key = old.key();
    assert_eq!(key.size(), 256);
    assert_eq!(key.to_pkcs8_der().unwrap().as_bytes(), old.pkcs8_der);
    assert_eq!(
        key.to_public_key()
            .to_public_key_pem(LineEnding::LF)
            .unwrap(),
        old.spki_pem
    );
    // Trimmed big-endian bytes, as `BigUint::to_bytes_be` gave on rsa 0.9.
    assert_eq!(key.n_bytes().to_vec(), old.modulus);
    assert_eq!(key.e_bytes().to_vec(), old.public_exponent);
    assert_eq!(old.modulus.len(), 256);
    assert_ne!(old.modulus[0], 0);
}

#[test]
fn rsa_0_9_ciphertext_decrypts_and_its_signatures_verify() {
    let old = OldRsaFixture::load();
    let key = old.key();
    let public = RsaPublicKey::from(&key);
    assert_eq!(
        rsa_ops::oaep_sha256_decrypt(&key, &old.oaep_sha256_ciphertext).unwrap(),
        old.plaintext
    );
    assert!(rsa_ops::pss_sha256_verify(
        public.clone(),
        &old.message,
        &old.pss_sha256_signature
    ));
    assert!(rsa_ops::pkcs1v15_sha256_verify(
        public.clone(),
        &old.message,
        &old.pkcs1v15_sha256_signature
    ));
    assert!(rsa_ops::pkcs1v15_sha512_verify(
        public.clone(),
        &old.message,
        &old.pkcs1v15_sha512_signature
    ));
    // A signature of one scheme or hash is not a signature of another.
    assert!(!rsa_ops::pss_sha256_verify(
        public.clone(),
        &old.message,
        &old.pkcs1v15_sha256_signature
    ));
    assert!(!rsa_ops::pkcs1v15_sha256_verify(
        public,
        &old.message,
        &old.pkcs1v15_sha512_signature
    ));
}

#[test]
fn pkcs1v15_signatures_are_the_bytes_rsa_0_9_produced() {
    let old = OldRsaFixture::load();
    // Blinding randomizes the computation, never the PKCS#1 v1.5 signature.
    for _ in 0..2 {
        assert_eq!(
            rsa_ops::pkcs1v15_sha256_sign(old.key(), &old.message).unwrap(),
            old.pkcs1v15_sha256_signature
        );
        assert_eq!(
            rsa_ops::pkcs1v15_sha512_sign(old.key(), &old.message).unwrap(),
            old.pkcs1v15_sha512_signature
        );
    }
}

#[test]
fn new_keys_round_trip_through_every_primitive() {
    let key = rsa_ops::generate_key(2048).unwrap();
    assert_eq!(key.size(), 256);
    let public = RsaPublicKey::from(&key);
    let message = b"a message";

    let ciphertext = rsa_ops::oaep_sha256_encrypt(&public, b"a secret").unwrap();
    assert_eq!(ciphertext.len(), 256);
    assert_ne!(
        ciphertext,
        rsa_ops::oaep_sha256_encrypt(&public, b"a secret").unwrap(),
        "OAEP is randomized"
    );
    assert_eq!(
        rsa_ops::oaep_sha256_decrypt(&key, &ciphertext).unwrap(),
        b"a secret"
    );
    let mut tampered = ciphertext.clone();
    tampered[100] ^= 1;
    assert!(rsa_ops::oaep_sha256_decrypt(&key, &tampered).is_err());
    assert!(rsa_ops::oaep_sha256_decrypt(&key, &ciphertext[1..]).is_err());
    // OAEP-SHA256 on a 2048-bit key carries at most 190 bytes.
    assert!(rsa_ops::oaep_sha256_encrypt(&public, &[7u8; 190]).is_ok());
    assert!(rsa_ops::oaep_sha256_encrypt(&public, &[7u8; 191]).is_err());

    let pss = rsa_ops::pss_sha256_sign(key.clone(), message).unwrap();
    assert_eq!(pss.len(), 256);
    assert_ne!(
        pss,
        rsa_ops::pss_sha256_sign(key.clone(), message).unwrap(),
        "PSS is salted"
    );
    assert!(rsa_ops::pss_sha256_verify(public.clone(), message, &pss));
    assert!(!rsa_ops::pss_sha256_verify(
        public.clone(),
        b"another",
        &pss
    ));
    assert!(!rsa_ops::pss_sha256_verify(
        public.clone(),
        message,
        &pss[1..]
    ));
    assert!(!rsa_ops::pss_sha256_verify(public.clone(), message, &[]));

    let pkcs1 = rsa_ops::pkcs1v15_sha256_sign(key.clone(), message).unwrap();
    assert!(rsa_ops::pkcs1v15_sha256_verify(
        public.clone(),
        message,
        &pkcs1
    ));
    assert!(!rsa_ops::pkcs1v15_sha256_verify(
        public.clone(),
        b"another",
        &pkcs1
    ));
    let sha512 = rsa_ops::pkcs1v15_sha512_sign(key, message).unwrap();
    assert!(rsa_ops::pkcs1v15_sha512_verify(
        public.clone(),
        message,
        &sha512
    ));
    assert!(!rsa_ops::pkcs1v15_sha512_verify(public, message, &pkcs1));
}

#[test]
fn keys_under_1024_bits_are_not_generated() {
    assert!(rsa_ops::generate_key(512).is_err());
}
