-- Re-hashes every stored invite token in place as a SHA-256 hex digest so raw
-- tokens are never persisted at rest. Not reversible: plaintext tokens cannot
-- be recovered after this migration runs; rollback keeps digests and existing
-- invite links must be resent.
CREATE EXTENSION IF NOT EXISTS pgcrypto;--> statement-breakpoint
UPDATE "invites" SET "token" = encode(digest("token", 'sha256'), 'hex');
