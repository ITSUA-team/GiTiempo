# Spec Delta — frontend-auth

## MODIFIED Requirements

### Requirement: Register Page Matches Approved Workflow

The user-web register page MUST follow the approved docs and `.pen` screens for content hierarchy, fields, actions, and responsive structure. Step 1 collects only the work email and confirms submission with an inbox-check state.

#### Scenario: Register form renders default fields

- **WHEN** the register page renders
- **THEN** the form collects only the `Work email` field
- **AND** the primary action submits the email-only verification request
- **AND** the secondary account action is an inline `Sign in` link to `/login`

#### Scenario: Register form validates before submit

- **GIVEN** the email field is blank or does not hold a valid email
- **WHEN** the user submits the register form
- **THEN** the frontend shows inline validation
- **AND** no registration API request is sent

#### Scenario: Submitted email shows the inbox confirmation

- **GIVEN** the backend answered a valid step-1 submission with the uniform acceptance
- **WHEN** the frontend handles the response
- **THEN** the register panel shows a check-your-inbox confirmation for the submitted address
- **AND** the panel offers a resend action that re-submits the same address through the initial endpoint

#### Scenario: Register page excludes unapproved account actions

- **WHEN** the register page renders
- **THEN** it does not show Google sign-up, invite acceptance, or password setup actions

## REMOVED Requirements

### Requirement: Register Submission Establishes Session

**Reason**: Step 1 of registration now returns a uniform acceptance with no credentials, so a register submission can no longer establish an application session; session establishment belongs to the completion page after email ownership is proven.

**Migration**: Replaced by `Register Submission Requests Email Verification` for the step-1 page and by `Registration Completion Page Proves Email Ownership` for the email-link completion page, which together cover the typed-client submission, loading/single-flight behavior, error mapping, and session entry previously specified here.

## ADDED Requirements

### Requirement: Register Submission Requests Email Verification

The user-web register page MUST submit the work email through a typed shared-contract client as a single-flight verification request and MUST NOT store any credential or session from step 1. Known step-1 failures map to stable inline and toast feedback.

#### Scenario: Verified submission flow

- **GIVEN** the user submits a valid work email on `/register`
- **WHEN** the initial registration endpoint answers with the uniform acceptance
- **THEN** the frontend shows the inbox confirmation
- **AND** it stores no access token, refresh token, or session state
- **AND** the user remains outside the authenticated app shell

#### Scenario: Register submit remains single-flight

- **GIVEN** a verification request is in progress
- **WHEN** the user interacts with the register form
- **THEN** the submit action shows loading and duplicate submissions are prevented

#### Scenario: Step-1 failure is mapped

- **GIVEN** a step-1 submission fails with a limited rate, an unavailable service, or an invalid email
- **WHEN** the frontend handles the failure
- **THEN** the page shows inline error feedback in the register panel with a toast for the failed submission
- **AND** the failure feedback reveals nothing about the address's account state

### Requirement: Registration Completion Page Proves Email Ownership

The user-web frontend SHALL provide a standalone completion route addressed by the verification token as a path segment. Opening the page MUST NOT consume the token, the page pre-fills the email read-only from a preview, and a valid completion submission enters the normal authenticated session.

#### Scenario: Completion route renders standalone with pre-filled email

- **GIVEN** the mailbox owner opens a registration verification link addressed to `/register/complete/<token>`
- **WHEN** the completion page renders
- **THEN** it renders outside the authenticated app shell
- **AND** it collects `Full name`, `Workspace name`, `Password`, and `Confirm password` and the owner acknowledgement
- **AND** it shows the email from the pending verification as read-only
- **AND** opening the page has not consumed the verification token

#### Scenario: Completion establishes the owner session

- **GIVEN** the owner submits a valid completion payload with the unclaimed token
- **WHEN** the completion endpoint returns the normal token pair
- **THEN** the frontend stores the access token in session state
- **AND** persists the refresh token for later restoration
- **AND** redirects to the dashboard

#### Scenario: Completion failure keeps the user on the completion page

- **GIVEN** the completion endpoint answers with the generic verification failure, a claimed-address failure, a validation failure, or throttling
- **WHEN** the frontend handles the response
- **THEN** it shows feedback in the completion panel without navigating away
- **AND** it stores no credential for any failure state
- **AND** the feedback does not reveal why the token was unusable beyond the generic failure classification
