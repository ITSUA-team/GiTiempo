/**
 * 0039's conversion predicate is the single source of truth for identifying a
 * legacy plaintext invite row: any stored token that is not a 64-char
 * lowercase hex SHA-256 digest is legacy. The digest reader's fallback and the
 * post-deploy backfill both key off this shape, so a converted (hashed) row
 * can never be matched as plaintext.
 */
export const SHA256_HEX_DIGEST_PATTERN = '^[0-9a-f]{64}$';
