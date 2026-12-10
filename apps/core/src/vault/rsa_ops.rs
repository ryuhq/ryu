//! RSA primitives shared by the vault engines, on `rsa` 0.10.
//!
//! One place owns the choices every engine has to make the same way:
//!
//! * The RNG. `rsa` 0.10 takes `rand_core` 0.10 generators, not the `rand` 0.8
//!   ones the rest of Core uses. Key generation, OAEP and blinding draw from
//!   the system RNG ([`SysRng`]), the generator `rsa` itself defaults to.
//! * Blinding. Every private-key operation here passes that RNG explicitly, so
//!   RSA base blinding (the mitigation for the Marvin timing side channel,
//!   RUSTSEC-2023-0071) does not depend on `rsa`'s default `getrandom` feature
//!   staying enabled: without an RNG these calls do not compile.
//! * Digests. `rsa` 0.10 is generic over `digest` 0.11 hashers, re-exported as
//!   `rsa::sha2`. They are distinct types from the `sha2` 0.10 hashers Core
//!   uses with `hmac` and `hkdf`, so the RSA digest never leaves this module.
//!
//! Paddings, hashes and encodings are the ones Core has always used
//! (RSAES-OAEP with SHA-256 and MGF1-SHA-256, RSASSA-PSS with SHA-256 and a
//! 32-byte salt, RSASSA-PKCS1-v1_5 with SHA-256 or SHA-512, PKCS#8 and SPKI).

use getrandom::SysRng;
use rsa::sha2::{Sha256, Sha512};
use rsa::signature::{RandomizedSigner, SignatureEncoding, Verifier};
use rsa::Oaep;
pub(crate) use rsa::{PrivateKey as RsaPrivateKey, PublicKey as RsaPublicKey};

/// The result of a signing helper: the signature's bytes.
pub(crate) type Signed = Result<Vec<u8>, rsa::signature::Error>;

/// A new two-prime key with a `bits`-bit modulus and exponent 65537. Slow:
/// callers on the async runtime run it on the blocking pool.
pub(crate) fn generate_key(bits: usize) -> rsa::Result<RsaPrivateKey> {
    RsaPrivateKey::new(&mut SysRng, bits)
}

/// RSAES-OAEP encryption with SHA-256 for both the label hash and MGF1.
pub(crate) fn oaep_sha256_encrypt(public: &RsaPublicKey, plaintext: &[u8]) -> rsa::Result<Vec<u8>> {
    public.encrypt(&mut SysRng, Oaep::<Sha256>::new(), plaintext)
}

/// Blinded RSAES-OAEP (SHA-256) decryption.
pub(crate) fn oaep_sha256_decrypt(key: &RsaPrivateKey, ciphertext: &[u8]) -> rsa::Result<Vec<u8>> {
    key.decrypt_blinded(&mut SysRng, Oaep::<Sha256>::new(), ciphertext)
}

/// Sign with the system RNG: it blinds the private-key operation and, for
/// PSS, supplies the salt.
fn sign_blinded<K, S>(signer: &K, message: &[u8]) -> Signed
where
    K: RandomizedSigner<S>,
    S: SignatureEncoding,
{
    signer
        .try_sign_with_rng(&mut SysRng, message)
        .map(|signature| signature.to_vec())
}

/// Blinded RSASSA-PSS signature with SHA-256 and a 32-byte salt.
pub(crate) fn pss_sha256_sign(key: RsaPrivateKey, message: &[u8]) -> Signed {
    sign_blinded(&rsa::pss::SigningKey::<Sha256>::new(key), message)
}

/// Blinded RSASSA-PKCS1-v1_5 signature with SHA-256.
pub(crate) fn pkcs1v15_sha256_sign(key: RsaPrivateKey, message: &[u8]) -> Signed {
    sign_blinded(&rsa::pkcs1v15::SigningKey::<Sha256>::new(key), message)
}

/// Blinded RSASSA-PKCS1-v1_5 signature with SHA-512 (SSH `rsa-sha2-512`).
pub(crate) fn pkcs1v15_sha512_sign(key: RsaPrivateKey, message: &[u8]) -> Signed {
    sign_blinded(&rsa::pkcs1v15::SigningKey::<Sha512>::new(key), message)
}

/// Whether `signature` is an RSASSA-PSS (SHA-256, 32-byte salt) signature of
/// `message`. A malformed signature is simply not valid.
pub(crate) fn pss_sha256_verify(public: RsaPublicKey, message: &[u8], signature: &[u8]) -> bool {
    rsa::pss::Signature::try_from(signature).is_ok_and(|signature| {
        rsa::pss::VerifyingKey::<Sha256>::new(public)
            .verify(message, &signature)
            .is_ok()
    })
}

/// Whether `signature` is an RSASSA-PKCS1-v1_5 (SHA-256) signature of `message`.
pub(crate) fn pkcs1v15_sha256_verify(
    public: RsaPublicKey,
    message: &[u8],
    signature: &[u8],
) -> bool {
    rsa::pkcs1v15::Signature::try_from(signature).is_ok_and(|signature| {
        rsa::pkcs1v15::VerifyingKey::<Sha256>::new(public)
            .verify(message, &signature)
            .is_ok()
    })
}

/// Whether `signature` is an RSASSA-PKCS1-v1_5 (SHA-512) signature of `message`.
#[cfg(test)]
pub(crate) fn pkcs1v15_sha512_verify(
    public: RsaPublicKey,
    message: &[u8],
    signature: &[u8],
) -> bool {
    rsa::pkcs1v15::Signature::try_from(signature).is_ok_and(|signature| {
        rsa::pkcs1v15::VerifyingKey::<Sha512>::new(public)
            .verify(message, &signature)
            .is_ok()
    })
}
