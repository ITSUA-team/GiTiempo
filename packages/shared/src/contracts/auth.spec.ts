import { describe, expect, it } from "vitest";

import {
  githubSessionRequestSchema,
  identityRecoveryAssessResponseSchema,
  identityRecoveryResolveRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  registrationErrorCodeSchema,
  switchWorkspaceRequestSchema,
} from "./auth.js";

const validRegisterRequest = {
  email: "owner@example.com",
  fullName: "Owner Person",
  workspaceName: "Acme Studio",
  password: "password123",
  ownerAcknowledgement: true,
};

describe("loginRequestSchema", () => {
  it("keeps the Google proof optional and accepts its maximum length", () => {
    expect(
      loginRequestSchema.parse({ firebaseIdToken: "firebase-id-token" }),
    ).toEqual({ firebaseIdToken: "firebase-id-token" });
    expect(
      loginRequestSchema.parse({
        firebaseIdToken: "firebase-id-token",
        googleIdToken: "g".repeat(16_384),
      }),
    ).toEqual({
      firebaseIdToken: "firebase-id-token",
      googleIdToken: "g".repeat(16_384),
    });
  });

  it("rejects blank, overlong, and unknown login fields", () => {
    expect(
      loginRequestSchema.safeParse({
        firebaseIdToken: "firebase-id-token",
        googleIdToken: "",
      }).success,
    ).toBe(false);
    expect(
      loginRequestSchema.safeParse({
        firebaseIdToken: "firebase-id-token",
        googleIdToken: "g".repeat(16_385),
      }).success,
    ).toBe(false);
    expect(
      loginRequestSchema.safeParse({
        firebaseIdToken: "firebase-id-token",
        unexpected: true,
      }).success,
    ).toBe(false);
  });
});

describe("registerRequestSchema", () => {
  it("accepts a valid first-owner registration payload", () => {
    const result = registerRequestSchema.parse(validRegisterRequest);

    expect(result).toEqual(validRegisterRequest);
  });

  it("rejects invalid email addresses", () => {
    const result = registerRequestSchema.safeParse({
      ...validRegisterRequest,
      email: "not-an-email",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["email"]);
  });

  it("rejects blank required text fields", () => {
    const result = registerRequestSchema.safeParse({
      ...validRegisterRequest,
      fullName: "   ",
      workspaceName: "",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ["fullName"],
      ["workspaceName"],
    ]);
  });

  it("rejects weak passwords", () => {
    const result = registerRequestSchema.safeParse({
      ...validRegisterRequest,
      password: "short",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["password"]);
  });

  it("requires owner acknowledgement to be true", () => {
    const result = registerRequestSchema.safeParse({
      ...validRegisterRequest,
      ownerAcknowledgement: false,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["ownerAcknowledgement"]);
  });

  it("rejects unknown payload keys", () => {
    const result = registerRequestSchema.safeParse({
      ...validRegisterRequest,
      role: "admin",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe("unrecognized_keys");
  });
});

describe("registrationErrorCodeSchema", () => {
  it("accepts each stable registration error identifier", () => {
    expect(registrationErrorCodeSchema.parse("duplicate_email")).toBe(
      "duplicate_email",
    );
    expect(registrationErrorCodeSchema.parse("weak_password")).toBe(
      "weak_password",
    );
    expect(
      registrationErrorCodeSchema.parse("invalid_workspace_name"),
    ).toBe("invalid_workspace_name");
    expect(registrationErrorCodeSchema.parse("rate_limited")).toBe(
      "rate_limited",
    );
    expect(
      registrationErrorCodeSchema.parse("registration_service_unavailable"),
    ).toBe("registration_service_unavailable");
  });

  it("rejects unknown registration error identifiers", () => {
    const result = registrationErrorCodeSchema.safeParse("firebase/email-taken");

    expect(result.success).toBe(false);
  });

  it("rejects the retired workspace-name availability error", () => {
    expect(
      registrationErrorCodeSchema.safeParse("workspace_name_unavailable").success,
    ).toBe(false);
  });

  it("keeps duplicate_email defined for frontend mapping compatibility", () => {
    expect(registrationErrorCodeSchema.parse("duplicate_email")).toBe(
      "duplicate_email",
    );
  });
});

describe("githubSessionRequestSchema", () => {
  it("accepts a non-empty handoff code", () => {
    expect(githubSessionRequestSchema.parse({ code: "abc" })).toEqual({
      code: "abc",
    });
  });

  it("rejects an empty code, an over-long code, and unknown keys", () => {
    expect(githubSessionRequestSchema.safeParse({ code: "" }).success).toBe(
      false,
    );
    expect(
      githubSessionRequestSchema.safeParse({ code: "a".repeat(4097) }).success,
    ).toBe(false);
    expect(
      githubSessionRequestSchema.safeParse({ code: "abc", extra: 1 }).success,
    ).toBe(false);
  });

  it("accepts a verifier for public clients and keeps it optional for web ones", () => {
    const verifier = "a".repeat(64);

    expect(
      githubSessionRequestSchema.parse({ code: "abc", verifier }),
    ).toEqual({ code: "abc", verifier });
    expect(githubSessionRequestSchema.parse({ code: "abc" })).toEqual({
      code: "abc",
    });
  });

  it("rejects a verifier too short to carry meaningful entropy", () => {
    expect(
      githubSessionRequestSchema.safeParse({ code: "abc", verifier: "short" })
        .success,
    ).toBe(false);
    expect(
      githubSessionRequestSchema.safeParse({
        code: "abc",
        verifier: "a".repeat(129),
      }).success,
    ).toBe(false);
  });
});

describe("switchWorkspaceRequestSchema", () => {
  it("accepts a strict workspace switch payload", () => {
    const payload = {
      refreshToken: "current-refresh-token",
      workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    };

    expect(switchWorkspaceRequestSchema.parse(payload)).toEqual(payload);
  });

  it("rejects invalid workspace identifiers", () => {
    const result = switchWorkspaceRequestSchema.safeParse({
      refreshToken: "current-refresh-token",
      workspaceId: "workspace-1",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["workspaceId"]);
  });

  it("requires the current refresh token", () => {
    const result = switchWorkspaceRequestSchema.safeParse({
      workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["refreshToken"]);
  });

  it("rejects unknown payload keys", () => {
    const result = switchWorkspaceRequestSchema.safeParse({
      refreshToken: "current-refresh-token",
      workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      workspaceName: "Acme Studio",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe("unrecognized_keys");
  });
});

describe("identityRecoveryAssessResponseSchema", () => {
  const assessRow = {
    reservationId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    normalizedEmail: "aged@example.com",
    firebaseUid: "firebase-aged-1",
    purpose: "registration",
    state: "reserved",
    registrationDisplayName: "Aged Owner",
    registrationWorkspaceName: "Acme Studio",
    createdAt: "2026-11-08T00:00:00.000Z",
  };

  it("parses a redacted aged-reservation row", () => {
    expect(identityRecoveryAssessResponseSchema.parse(assessRow)).toEqual(
      assessRow,
    );
  });

  it("accepts null registration names", () => {
    expect(
      identityRecoveryAssessResponseSchema.parse({
        ...assessRow,
        registrationDisplayName: null,
        registrationWorkspaceName: null,
      }),
    ).toEqual({
      ...assessRow,
      registrationDisplayName: null,
      registrationWorkspaceName: null,
    });
  });

  it("never accepts registration secrets or unknown keys", () => {
    const result = identityRecoveryAssessResponseSchema.safeParse({
      ...assessRow,
      password: "password123",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe("unrecognized_keys");
  });

  it("rejects a non-registration purpose and a non-reserved state", () => {
    expect(
      identityRecoveryAssessResponseSchema.safeParse({
        ...assessRow,
        purpose: "invitation",
      }).success,
    ).toBe(false);
    expect(
      identityRecoveryAssessResponseSchema.safeParse({
        ...assessRow,
        state: "bound",
      }).success,
    ).toBe(false);
  });

  it("rejects invalid identifiers and timestamps", () => {
    expect(
      identityRecoveryAssessResponseSchema.safeParse({
        ...assessRow,
        reservationId: "reservation-aged",
      }).success,
    ).toBe(false);
    expect(
      identityRecoveryAssessResponseSchema.safeParse({
        ...assessRow,
        createdAt: "2026-11-08T00:00:00",
      }).success,
    ).toBe(false);
  });
});

describe("identityRecoveryResolveRequestSchema", () => {
  const resolveRequest = {
    reservationId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    operatorDecision: "Confirmed the Firebase UID no longer exists",
  };

  it("accepts a resolve payload", () => {
    expect(identityRecoveryResolveRequestSchema.parse(resolveRequest)).toEqual(
      resolveRequest,
    );
  });

  it("rejects a blank or overlong operator decision", () => {
    expect(
      identityRecoveryResolveRequestSchema.safeParse({
        ...resolveRequest,
        operatorDecision: "",
      }).success,
    ).toBe(false);
    expect(
      identityRecoveryResolveRequestSchema.parse({
        ...resolveRequest,
        operatorDecision: "r".repeat(255),
      }).operatorDecision,
    ).toHaveLength(255);
    expect(
      identityRecoveryResolveRequestSchema.safeParse({
        ...resolveRequest,
        operatorDecision: "r".repeat(256),
      }).success,
    ).toBe(false);
  });

  it("rejects invalid reservation identifiers and unknown keys", () => {
    expect(
      identityRecoveryResolveRequestSchema.safeParse({
        ...resolveRequest,
        reservationId: "reservation-aged",
      }).success,
    ).toBe(false);
    expect(
      identityRecoveryResolveRequestSchema.safeParse({
        ...resolveRequest,
        operatorIdentity: "operator-1",
      }).success,
    ).toBe(false);
  });
});
