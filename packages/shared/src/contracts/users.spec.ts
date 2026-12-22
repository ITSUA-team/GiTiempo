import { describe, expect, it } from "vitest";

import {
  currentUserWorkspaceMembershipListResponseSchema,
  updateUserSchema,
  userResponseSchema,
} from "./users.js";

const validWorkspaceMembershipList = {
  items: [
    {
      workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001",
      workspaceName: "GiTiempo Studio",
      role: "admin",
      isCurrent: true,
    },
    {
      workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
      workspaceName: "Client Delivery",
      role: "member",
      isCurrent: false,
    },
  ],
};

const avatarUrlBase = "https://cdn.example.com/";

const avatarUrlOfLength = (length: number): string =>
  avatarUrlBase + "a".repeat(length - avatarUrlBase.length);

describe("updateUserSchema", () => {
  it("accepts an https avatar URL alone or with a display name", () => {
    const avatarUrl = avatarUrlOfLength(100);

    expect(updateUserSchema.parse({ avatarUrl })).toEqual({ avatarUrl });
    expect(
      updateUserSchema.parse({ displayName: "Owner Person", avatarUrl }),
    ).toEqual({ displayName: "Owner Person", avatarUrl });
  });

  it("keeps the 2048-character avatar URL limit", () => {
    expect(
      updateUserSchema.safeParse({ avatarUrl: avatarUrlOfLength(2048) })
        .success,
    ).toBe(true);
    expect(
      updateUserSchema.safeParse({ avatarUrl: avatarUrlOfLength(2049) })
        .success,
    ).toBe(false);
  });

  it("rejects avatar URLs that do not use the https: scheme", () => {
    const rejectedAvatarUrls = [
      "http://cdn.example.com/avatar.png",
      "javascript:alert(1)",
      "data:image/png;base64,iVBORw0KGgo=",
      "ftp://cdn.example.com/avatar.png",
      "//cdn.example.com/avatar.png",
    ];

    for (const avatarUrl of rejectedAvatarUrls) {
      const result = updateUserSchema.safeParse({ avatarUrl });
      expect(result.success, avatarUrl).toBe(false);
      expect(result.error?.issues[0]?.path, avatarUrl).toEqual([
        "avatarUrl",
      ]);
    }
  });

  it("keeps a null or absent avatar unchanged", () => {
    expect(updateUserSchema.parse({ avatarUrl: null })).toEqual({
      avatarUrl: null,
    });
    expect(
      updateUserSchema.parse({ displayName: "Owner Person", avatarUrl: null }),
    ).toEqual({ displayName: "Owner Person", avatarUrl: null });
    expect(updateUserSchema.parse({ displayName: "Owner Person" })).toEqual({
      displayName: "Owner Person",
    });
  });

  it("rejects an empty update payload", () => {
    const result = updateUserSchema.safeParse({});

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "At least one field must be provided",
    );
  });
});

describe("userResponseSchema", () => {
  it("keeps response avatar URLs permissive across schemes", () => {
    const response = {
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      email: "owner@example.com",
      displayName: "Owner Person",
      avatarUrl: "http://cdn.example.com/avatar.png",
      role: "admin",
      canViewInvoices: false,
      createdAt: "2026-11-08T00:00:00.000Z",
      updatedAt: "2026-11-08T00:00:00.000Z",
    };

    expect(userResponseSchema.parse(response).avatarUrl).toBe(
      "http://cdn.example.com/avatar.png",
    );
  });
});

describe("currentUserWorkspaceMembershipListResponseSchema", () => {
  it("accepts a valid multi-workspace membership payload", () => {
    expect(
      currentUserWorkspaceMembershipListResponseSchema.parse(
        validWorkspaceMembershipList,
      ),
    ).toEqual(validWorkspaceMembershipList);
  });

  it("rejects unknown item keys", () => {
    const result = currentUserWorkspaceMembershipListResponseSchema.safeParse({
      items: [
        {
          ...validWorkspaceMembershipList.items[0],
          joinedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe("unrecognized_keys");
  });

  it("rejects unknown roles", () => {
    const result = currentUserWorkspaceMembershipListResponseSchema.safeParse({
      items: [
        {
          ...validWorkspaceMembershipList.items[0],
          role: "owner",
        },
      ],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["items", 0, "role"]);
  });

  it("requires exactly one current workspace membership", () => {
    const zeroCurrent = currentUserWorkspaceMembershipListResponseSchema.safeParse(
      {
        items: validWorkspaceMembershipList.items.map((item) => ({
          ...item,
          isCurrent: false,
        })),
      },
    );
    const twoCurrent = currentUserWorkspaceMembershipListResponseSchema.safeParse(
      {
        items: validWorkspaceMembershipList.items.map((item) => ({
          ...item,
          isCurrent: true,
        })),
      },
    );

    expect(zeroCurrent.success).toBe(false);
    expect(zeroCurrent.error?.issues[0]?.path).toEqual(["items"]);
    expect(twoCurrent.success).toBe(false);
    expect(twoCurrent.error?.issues[0]?.path).toEqual(["items"]);
  });
});
