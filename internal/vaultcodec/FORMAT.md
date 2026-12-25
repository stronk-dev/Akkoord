# AKVLT001 recording format

Each immutable object is one self-contained file. The storage worker sees the opaque object name, version, original length, key ID and SHA-256 digest. With encryption off the worker can read the audio. With encryption on it can still recognize known files by their digest. Both modes authenticate every range in Akkoord. Transport authentication, authorization and access checks on each playback request remain the caller's responsibility.

## Recovery and rotation

Back up the original target identity, exact object names, database, versioned data files and server keys independently of the worker. Use an operator-only directory. The regular files `integrity.key` and `<id>.key` each hold exactly 32 independent random bytes, with no newline and no group or other permissions. Encryption IDs match `[a-zA-Z0-9_-]{1,48}`. Keep `integrity` reserved.

A recovery needs the same target identity and `integrity.key`, even in plaintext mode. Supply all historical encryption keys under their original names. Verify a complete `GetUncached` read against the size and plaintext SHA-256 in the restored database. `Inspect` and `Stat` authenticate the header and check total length. Only reading the payload authenticates its contents.

A store that held raw objects before it was wrapped (the S3 bucket) sets `AllowPlain`: an object without the `AKVLT001` magic is read as it is, unauthenticated by the codec, and the caller checks it against its recorded size and digest. `SetActiveKey` changes the key for new writes at runtime (empty: plaintext).

To rotate encryption keys, install and back up a fresh key under a new ID, check recovery independently, then change `ActiveKey` for new writes. Empty selects plaintext. Existing files carry their own settings. Missing or wrong keys fail closed. Keep old keys through the lifetime of copies and backups. Never change `integrity.key` in place. Migrating old copies requires a fresh object name, verified copy, transactional pointer switch and retention of the old copy for rollback.

## Byte layout

Integer fields use unsigned big-endian encoding. Offsets are zero-based. The 160-byte header precedes contiguous chunks of 262,144 plaintext bytes, with a shorter final chunk if needed.

| Offset | Bytes | Contents |
| --- | ---: | --- |
| 0 | 8 | ASCII `AKVLT001` |
| 8 | 8 | Plaintext length from 1 byte to 8 TiB |
| 16 | 48 | ASCII encryption key ID padded on the right with zero bytes, all zero for plaintext |
| 64 | 32 | Raw SHA-256 of the entire plaintext |
| 96 | 32 | Header authenticator T |
| 128 | 32 | Encryption key verifier or zero bytes in plaintext mode |

Below, `H(key, ...)` means HMAC-SHA-256 of the concatenation of all remaining arguments. Strings are literal bytes without terminators. `I` is the integrity key. `K` is the selected encryption key. The target and object name are the exact strings passed to the wrapper. `N(i)` is four zero bytes followed by a uint64 chunk index beginning at zero.

```text
identity = H(I, "identity/1", uint64(len(target)), target, name)
T        = H(I, "header/1", identity, header[0:96])
verifier = H(K, "check/1", T)
```

* Plaintext chunks store the data followed by `H(H(I, "plain/1", T), N(i), data)`. The trailer is 32 bytes.
* Encrypted chunks store AES-256-GCM ciphertext followed by its 16-byte tag. Use key `H(K, "aes/1", T)`, nonce `N(i)` and additional authenticated data `T`.

The encoded size is `160 + length + ceil(length / 262144) * trailerSize`. Chunk `i` begins at `160 + i * (262144 + trailerSize)`. A small seek fetches one authenticated chunk at a time. The wrapper releases bytes only from verified chunks.

Deterministic encoding supports resuming an interrupted transfer. Each encryption key derivation binds the target, object name, format, key ID, size and digest. Before encryption the writer verifies the entire input length and digest and saves one SHA-256 per chunk in memory. It rejects changed chunks before encrypting during either the encoded checksum pass or the transfer pass. This prevents a false digest or source mutation from reusing a nonce with different data. Normal seekable files need three sequential reads and no extra file. A non-seekable input needs temporary local plaintext scratch under the OS temporary directory.

## Cache boundary

Use a private cache directory per server instance. The disk cache holds the encoded chunks as stored, including tags. In plaintext mode this includes readable audio. Each new stream still requires a fresh authenticated header and exact size from the destination. A missing destination prevents opening new streams even with a warm cache. An open stream can finish verified chunks and reports an error on an unavailable miss.

Cache identities bind the target, object name, generation metadata and chunk index. Each hit validates the chunk. A pinned chunk survives eviction until the reader changes chunks or closes. Admission respects the encoded byte limit and free-space reserve, including the optional pending upload allowance. Verification reads bypass both cache lookup and population. After the destination acknowledges an explicit deletion the wrapper cancels outstanding reads of that object and rejects late range replies. Already pinned cache entries are purged once their pins are released.

[Compatibility fixtures](codec_test.go) cover both file formats. [Cache tests](cache_test.go) cover pinned reads, reserves, interrupted streams and corruption.
