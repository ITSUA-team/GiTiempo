export class SessionContextChangedError extends Error {
  constructor(readonly localSessionInvalidated = false) {
    super("Your session changed. Please try again.");
    this.name = "SessionContextChangedError";
  }
}
