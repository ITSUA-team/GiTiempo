-- Re-hashes every stored invite token in place as a SHA-256 hex digest so raw
-- tokens are never persisted at rest. Idempotent: rows already holding a
-- 64-char lowercase hex digest are skipped, so a replay or manual re-run
-- cannot double-hash tokens and silently invalidate every invite link.
-- Not reversible: plaintext tokens cannot be recovered after this migration
-- runs; rollback keeps digests and existing invite links must be resent.
CREATE EXTENSION IF NOT EXISTS pgcrypto;--> statement-breakpoint
UPDATE "invites" SET "token" = encode(digest("token", 'sha256'), 'hex')
WHERE "token" !~ '^[0-9a-f]{64}$';
