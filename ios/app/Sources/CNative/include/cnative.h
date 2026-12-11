// C parts of the iPhone app: SQLite3 Multiple Ciphers (same source as the Windows app), scrypt and gzip.
#ifndef CNATIVE_H
#define CNATIVE_H

#include <stddef.h>
#include <stdint.h>
#include "sqlite3.h"

/** scrypt (RFC 7914). Returns 0 on success. */
int cm_scrypt(const uint8_t *pw, size_t pwlen, const uint8_t *salt, size_t saltlen, uint64_t N, uint32_t r, uint32_t p, uint8_t *out, size_t outlen);

/** gzip / gunzip (zlib, gzip wrapper). The result is malloc'd: free it with cm_free. Return 0 on success. */
int cm_gzip(const uint8_t *in, size_t inlen, uint8_t **out, size_t *outlen);
int cm_gunzip(const uint8_t *in, size_t inlen, size_t max, uint8_t **out, size_t *outlen);
void cm_free(void *p);

/** SQLITE_TRANSIENT is a macro Swift can't see. */
sqlite3_destructor_type cm_sqlite_transient(void);

#endif
