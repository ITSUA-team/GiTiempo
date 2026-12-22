# Spec Delta — api-vps-docker-deploy

## MODIFIED Requirements

### Requirement: API Docker Image

The system SHALL build `@gitiempo/api` as a Docker image from the monorepo with all runtime artifacts required to start the compiled NestJS API.

#### Scenario: API image starts with runtime artifacts

- **WHEN** the API Docker image is built from a valid repository checkout
- **THEN** the image contains the compiled API application, required workspace runtime package artifacts, and committed database migrations
- **AND** the default container command starts the API HTTP server from the compiled NestJS entrypoint on the configured `PORT`

#### Scenario: API image runs without development tooling

- **WHEN** the API Docker image starts in its default runtime mode
- **THEN** it does not require repository source files, local `node_modules`, `drizzle-kit`, or a developer `.env` file from the host

#### Scenario: API image defaults to a production runtime mode

- **WHEN** the API Docker image starts without an explicit runtime mode override in the container environment
- **THEN** it runs with `NODE_ENV=production`
- **AND** development-only behaviors such as stack traces in error responses or non-`Secure` session cookies are not enabled by the image default

### Requirement: Staging API Runtime Configuration

The system SHALL document and support staging API runtime configuration without committing real secrets.

#### Scenario: Staging deploy path is environment-driven

- **WHEN** the staging deploy workflow runs
- **THEN** it uses the deploy path configured in the staging GitHub Environment
- **AND** the repository does not hard-code `/root/gitiempo` as a universal deploy path for every environment

#### Scenario: Staging runtime uses development mode

- **WHEN** the staging API service starts with the documented staging runtime env
- **THEN** it runs with `NODE_ENV=development`
- **AND** the API and migration services receive the VPS runtime `.env` through Compose `env_file`
- **AND** it uses the configured database, CORS origins, app URLs, JWT secrets, Firebase values, and integration secrets from the VPS runtime environment
- **AND** the API container listens on fixed internal port `3000` while `API_HOST_BIND` and `API_HOST_PORT` configure only the host-side ingress target

#### Scenario: Database initialization and connection env are distinct

- **WHEN** the PostgreSQL service starts with an empty data volume
- **THEN** it initializes the database, user, and password from `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD`
- **AND** the API and migration services connect with `DATABASE_URL`
- **AND** documentation states that `DATABASE_URL` must match the configured `POSTGRES_*` database, user, and password

#### Scenario: Runtime and deploy public URL env are distinct

- **WHEN** runtime environment examples are added to the repository
- **THEN** `APP_URL` is documented as the API runtime public callback base URL
- **AND** `PUBLIC_API_URL` is documented as a GitHub Environment value for deploy readiness checks rather than a VPS runtime `.env` value

#### Scenario: Runtime secrets remain outside git

- **WHEN** runtime environment examples are added to the repository
- **THEN** they contain safe placeholders only
- **AND** real VPS `.env` files remain ignored and uncommitted

#### Scenario: VPS pulls API images with ephemeral GHCR auth

- **WHEN** the API deploy workflow rolls out a private GHCR API image
- **THEN** the workflow performs a temporary GHCR login on the VPS before `docker compose pull`
- **AND** it uses an ephemeral Docker config that is removed after the pull
- **AND** it passes the GHCR token over SSH stdin rather than storing it in the VPS runtime `.env` or default Docker config

#### Scenario: Runtime env template defaults are production-safe

- **WHEN** the committed runtime environment template is copied to a fresh deployment without edits
- **THEN** the API runtime mode defaults to production
- **AND** Swagger defaults to disabled
- **AND** the template documents that staging deployments opt explicitly into development mode instead of inheriting it as a default
- **AND** the template includes a placeholder for the dedicated OAuth state secret used to sign GitHub sign-in state tokens

## ADDED Requirements

### Requirement: Production Deploys Run The API In Production Runtime Mode

The API deploy workflow MUST refuse to roll out the production environment when the runtime environment is not configured for production mode.

#### Scenario: Production rollout asserts production runtime mode

- **GIVEN** the API deploy workflow runs for the production environment
- **WHEN** the rollout reaches the API service recreation on the VPS
- **THEN** the workflow asserts the remote runtime `.env` sets `NODE_ENV=production`
- **AND** the workflow aborts with a failed step when the assertion does not hold

#### Scenario: Non-production environments are not blocked by the guard

- **GIVEN** the API deploy workflow runs for an environment that is intentionally non-production, such as staging
- **WHEN** the runtime mode is documented as deliberate for that environment
- **THEN** the production-mode assertion does not apply
- **AND** the rollout proceeds with the environment's documented runtime mode

### Requirement: Production Runtime Environment Validation

In production mode, API startup MUST reject unsafe runtime environment combinations before serving traffic, so environments relying on defaults can never run in an unsafe-but-bootable state.

#### Scenario: Placeholder values are rejected

- **GIVEN** the API starts in production mode with secrets left at their committed template placeholder values
- **WHEN** startup validates the environment
- **THEN** validation fails with errors naming the variables that still carry placeholders
- **AND** the API does not start

#### Scenario: Firebase emulator is rejected in production

- **GIVEN** the API starts in production mode with the Firebase Auth emulator host variable set
- **WHEN** startup validates the environment
- **THEN** validation rejects the emulator host configuration
- **AND** the API does not start

#### Scenario: GitHub App configuration and encryption key are required in production

- **GIVEN** the API starts in production mode
- **WHEN** startup validates the environment
- **THEN** the GitHub App integration variables, application and SPA URLs, and a dedicated OAuth state secret are required
- **AND** the token encryption key is required and must decode to exactly 32 bytes
- **AND** a missing GitHub App variable, missing encryption key, wrong encryption-key length, or missing OAuth state secret fails startup

#### Scenario: Unsafe combinations are covered by unit tests

- **GIVEN** the environment validation unit test suite
- **WHEN** each unsafe production combination is exercised
- **THEN** it fails with an error naming the offending variable
- **AND** each safe production combination is accepted
