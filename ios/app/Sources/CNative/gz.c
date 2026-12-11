// gzip / gunzip with the system zlib, like Node's zlib.gzipSync / gunzipSync.
#include <stdlib.h>
#include <string.h>
#include <zlib.h>
#include "cnative.h"

void cm_free(void *p) { free(p); }

sqlite3_destructor_type cm_sqlite_transient(void) { return SQLITE_TRANSIENT; }

int cm_gzip(const uint8_t *in, size_t inlen, uint8_t **out, size_t *outlen) {
  z_stream s;
  memset(&s, 0, sizeof s);
  if (deflateInit2(&s, Z_DEFAULT_COMPRESSION, Z_DEFLATED, 15 + 16, 8, Z_DEFAULT_STRATEGY) != Z_OK) return -1;
  size_t cap = deflateBound(&s, (uLong)inlen) + 32;
  uint8_t *buf = malloc(cap);
  if (!buf) { deflateEnd(&s); return -1; }
  s.next_in = (Bytef *)in;
  s.avail_in = (uInt)inlen;
  s.next_out = buf;
  s.avail_out = (uInt)cap;
  int rc = deflate(&s, Z_FINISH);
  if (rc != Z_STREAM_END) { deflateEnd(&s); free(buf); return -1; }
  *outlen = s.total_out;
  *out = buf;
  deflateEnd(&s);
  return 0;
}

int cm_gunzip(const uint8_t *in, size_t inlen, size_t max, uint8_t **out, size_t *outlen) {
  z_stream s;
  memset(&s, 0, sizeof s);
  if (inflateInit2(&s, 15 + 16) != Z_OK) return -1;
  size_t cap = inlen * 4 + 1024;
  if (cap > max + 1) cap = max + 1;
  uint8_t *buf = malloc(cap);
  if (!buf) { inflateEnd(&s); return -1; }
  s.next_in = (Bytef *)in;
  s.avail_in = (uInt)inlen;
  int rc;
  for (;;) {
    s.next_out = buf + s.total_out;
    s.avail_out = (uInt)(cap - s.total_out);
    rc = inflate(&s, Z_NO_FLUSH);
    if (rc == Z_STREAM_END) break;
    if (rc != Z_OK && rc != Z_BUF_ERROR) { inflateEnd(&s); free(buf); return -1; }
    if (s.avail_out == 0) {
      if (cap > max) { inflateEnd(&s); free(buf); return -2; }
      size_t next = cap * 2;
      if (next > max + 1) next = max + 1;
      uint8_t *b2 = realloc(buf, next);
      if (!b2) { inflateEnd(&s); free(buf); return -1; }
      buf = b2;
      cap = next;
    } else if (rc == Z_BUF_ERROR) { inflateEnd(&s); free(buf); return -1; }
  }
  if (s.total_out > max) { inflateEnd(&s); free(buf); return -2; }
  *outlen = s.total_out;
  *out = buf;
  inflateEnd(&s);
  return 0;
}
