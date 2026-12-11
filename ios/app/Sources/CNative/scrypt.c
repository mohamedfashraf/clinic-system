// scrypt (RFC 7914), same output as Node's crypto.scrypt. PBKDF2-HMAC-SHA256 from CommonCrypto (OpenSSL when tested on Linux).
#include <stdlib.h>
#include <string.h>
#include "cnative.h"

#ifdef __APPLE__
#include <CommonCrypto/CommonCryptoError.h>
#include <CommonCrypto/CommonKeyDerivation.h>
static int pbkdf2(const uint8_t *pw, size_t pwlen, const uint8_t *salt, size_t saltlen, uint8_t *out, size_t outlen) {
  return CCKeyDerivationPBKDF(kCCPBKDF2, (const char *)pw, pwlen, salt, saltlen, kCCPRFHmacAlgSHA256, 1, out, outlen) == kCCSuccess ? 0 : -1;
}
#else
#include <openssl/evp.h>
static int pbkdf2(const uint8_t *pw, size_t pwlen, const uint8_t *salt, size_t saltlen, uint8_t *out, size_t outlen) {
  return PKCS5_PBKDF2_HMAC((const char *)pw, (int)pwlen, salt, (int)saltlen, 1, EVP_sha256(), (int)outlen, out) == 1 ? 0 : -1;
}
#endif

#define R(a, b) (((a) << (b)) | ((a) >> (32 - (b))))

static void salsa20_8(uint32_t B[16]) {
  uint32_t x[16];
  memcpy(x, B, 64);
  for (int i = 0; i < 8; i += 2) {
    x[4] ^= R(x[0] + x[12], 7);   x[8] ^= R(x[4] + x[0], 9);
    x[12] ^= R(x[8] + x[4], 13);  x[0] ^= R(x[12] + x[8], 18);
    x[9] ^= R(x[5] + x[1], 7);    x[13] ^= R(x[9] + x[5], 9);
    x[1] ^= R(x[13] + x[9], 13);  x[5] ^= R(x[1] + x[13], 18);
    x[14] ^= R(x[10] + x[6], 7);  x[2] ^= R(x[14] + x[10], 9);
    x[6] ^= R(x[2] + x[14], 13);  x[10] ^= R(x[6] + x[2], 18);
    x[3] ^= R(x[15] + x[11], 7);  x[7] ^= R(x[3] + x[15], 9);
    x[11] ^= R(x[7] + x[3], 13);  x[15] ^= R(x[11] + x[7], 18);
    x[1] ^= R(x[0] + x[3], 7);    x[2] ^= R(x[1] + x[0], 9);
    x[3] ^= R(x[2] + x[1], 13);   x[0] ^= R(x[3] + x[2], 18);
    x[6] ^= R(x[5] + x[4], 7);    x[7] ^= R(x[6] + x[5], 9);
    x[4] ^= R(x[7] + x[6], 13);   x[5] ^= R(x[4] + x[7], 18);
    x[11] ^= R(x[10] + x[9], 7);  x[8] ^= R(x[11] + x[10], 9);
    x[9] ^= R(x[8] + x[11], 13);  x[10] ^= R(x[9] + x[8], 18);
    x[12] ^= R(x[15] + x[14], 7); x[13] ^= R(x[12] + x[15], 9);
    x[14] ^= R(x[13] + x[12], 13); x[15] ^= R(x[14] + x[13], 18);
  }
  for (int i = 0; i < 16; i++) B[i] += x[i];
}

static void blkxor(uint32_t *d, const uint32_t *s, size_t n) {
  for (size_t i = 0; i < n; i++) d[i] ^= s[i];
}

static void blockmix(uint32_t *B, uint32_t *Y, size_t r) {
  uint32_t X[16];
  memcpy(X, &B[(2 * r - 1) * 16], 64);
  for (size_t i = 0; i < 2 * r; i++) {
    blkxor(X, &B[i * 16], 16);
    salsa20_8(X);
    memcpy(&Y[i * 16], X, 64);
  }
  for (size_t i = 0; i < r; i++) memcpy(&B[i * 16], &Y[(2 * i) * 16], 64);
  for (size_t i = 0; i < r; i++) memcpy(&B[(i + r) * 16], &Y[(2 * i + 1) * 16], 64);
}

static uint32_t le32(const uint8_t *p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static void le32enc(uint8_t *p, uint32_t x) {
  p[0] = x & 0xff; p[1] = (x >> 8) & 0xff; p[2] = (x >> 16) & 0xff; p[3] = (x >> 24) & 0xff;
}

static void smix(uint8_t *B, size_t r, uint64_t N, uint32_t *V, uint32_t *XY) {
  uint32_t *X = XY, *Y = &XY[32 * r];
  for (size_t k = 0; k < 32 * r; k++) X[k] = le32(&B[4 * k]);
  for (uint64_t i = 0; i < N; i++) {
    memcpy(&V[i * 32 * r], X, 128 * r);
    blockmix(X, Y, r);
  }
  for (uint64_t i = 0; i < N; i++) {
    uint64_t j = (((uint64_t)X[(2 * r - 1) * 16 + 1] << 32) | X[(2 * r - 1) * 16]) & (N - 1);
    blkxor(X, &V[j * 32 * r], 32 * r);
    blockmix(X, Y, r);
  }
  for (size_t k = 0; k < 32 * r; k++) le32enc(&B[4 * k], X[k]);
}

int cm_scrypt(const uint8_t *pw, size_t pwlen, const uint8_t *salt, size_t saltlen, uint64_t N, uint32_t r, uint32_t p, uint8_t *out, size_t outlen) {
  if (N < 2 || (N & (N - 1)) != 0 || r == 0 || p == 0) return -1;
  if ((uint64_t)r * p >= (1u << 30) || N > SIZE_MAX / 128 / r) return -1;
  size_t blen = (size_t)p * 128 * r;
  uint8_t *B = malloc(blen);
  uint32_t *XY = malloc(256 * r);
  uint32_t *V = malloc((size_t)N * 128 * r);
  int rc = -1;
  if (!B || !XY || !V) goto done;
  if (pbkdf2(pw, pwlen, salt, saltlen, B, blen)) goto done;
  for (uint32_t i = 0; i < p; i++) smix(&B[(size_t)i * 128 * r], r, N, V, XY);
  if (pbkdf2(pw, pwlen, B, blen, out, outlen)) goto done;
  rc = 0;
done:
  if (B) { memset(B, 0, blen); free(B); }
  free(XY);
  free(V);
  return rc;
}
