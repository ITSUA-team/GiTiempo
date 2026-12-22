-- Re-hashes every stored invite token in place as a SHA-256 hex digest so raw
-- tokens are never persisted at rest.
--
-- Data-only conversion executed OUTSIDE the drizzle journal on purpose: it must
-- run only after the digest+legacy reader image is serving (post-deploy
-- backfill step in .github/workflows/deploy-api.yml), never before the image
-- swap, so the plaintext-only image is never left serving rows it cannot read
-- and a failed rollout never invalidates invite links. Re-running this
-- statement is part of the deploy contract: the post-deploy backfill replays
-- it after every rollout, which also converts any plaintext row the previous
-- image wrote during the rollout overlap window.
-- The WHERE predicate below is the single source of truth for "legacy
-- plaintext row" and is mirrored by the API reader (SHA256_HEX_DIGEST_PATTERN
-- in src/invites/services/invite-token-format.ts): rows already holding a
-- 64-char lowercase hex digest are skipped, so a replay or manual re-run
-- cannot double-hash tokens and silently invalidate every invite link.
-- Not reversible: plaintext tokens cannot be recovered after conversion, and
-- hashing is one-way, so there is no data rollback. The supported image
-- rollback target after conversion is a build that reads digests (the API
-- shipped with this migration); a plaintext-only image cannot resolve hashed
-- rows. Invite links never need to be resent: the originally delivered raw
-- tokens keep resolving through the digest reader.
CREATE EXTENSION IF NOT EXISTS pgcrypto;--> statement-breakpoint
UPDATE "invites" SET "token" = encode(digest("token", 'sha256'), 'hex')
WHERE "token" !~ '^[0-9a-f]{64}$';
