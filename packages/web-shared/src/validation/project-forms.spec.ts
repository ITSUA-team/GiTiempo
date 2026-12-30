import { describe, expect, it } from "vitest";

import { projectEditFormSchema, projectGeneralInfoFormSchema } from "./project-forms";

const basePayload = {
  name: "Client work",
  description: "Retainer work",
  color: "#00A2FF",
  visibility: "private",
  defaultBillableForTasks: true,
  timeRoundingStepMinutes: 30,
};

describe("projectGeneralInfoFormSchema", () => {
  it("parses a complete general-info payload", () => {
    const result = projectGeneralInfoFormSchema.safeParse(basePayload);

    expect(result.success).toBe(true);
    expect(result.data).toEqual(basePayload);
  });

  describe("name", () => {
    it("trims surrounding whitespace", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        name: "  Client work  ",
      });

      expect(result.success).toBe(true);
      expect(result.data?.name).toBe("Client work");
    });

    it("rejects a whitespace-only name", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        name: "   ",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["name"]);
      expect(result.error?.issues[0]?.message).toBe(
        "Project name is required",
      );
    });

    it("rejects a missing name", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        description: basePayload.description,
        color: basePayload.color,
        visibility: basePayload.visibility,
        defaultBillableForTasks: basePayload.defaultBillableForTasks,
        timeRoundingStepMinutes: basePayload.timeRoundingStepMinutes,
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["name"]);
    });

    it("rejects a name longer than 255 characters", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        name: "a".repeat(256),
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["name"]);
    });
  });

  describe("description", () => {
    it("resolves an empty description to null", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        description: "",
      });

      expect(result.success).toBe(true);
      expect(result.data?.description).toBeNull();
    });

    it("passes a null description through", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        description: null,
      });

      expect(result.success).toBe(true);
      expect(result.data?.description).toBeNull();
    });

    it("accepts a description of up to 2000 characters", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        description: "d".repeat(2000),
      });

      expect(result.success).toBe(true);
      expect(result.data?.description).toBe("d".repeat(2000));
    });

    it("rejects a description longer than 2000 characters", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        description: "d".repeat(2001),
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["description"]);
    });
  });

  describe("color", () => {
    it("resolves an empty color to null", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "",
      });

      expect(result.success).toBe(true);
      expect(result.data?.color).toBeNull();
    });

    it("passes a null color through", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: null,
      });

      expect(result.success).toBe(true);
      expect(result.data?.color).toBeNull();
    });

    it("accepts six-digit hex colors in upper and lower case", () => {
      expect(
        projectGeneralInfoFormSchema.safeParse({ ...basePayload, color: "#00A2FF" })
          .success,
      ).toBe(true);
      expect(
        projectGeneralInfoFormSchema.safeParse({ ...basePayload, color: "#00a2ff" })
          .success,
      ).toBe(true);
    });

    // PrimeVue ColorPicker emits hex without the `#` prefix; the form input
    // must stay saveable, so a bare hex is normalized onto the PATCH color.
    it("normalizes a bare hex color into the #RRGGBB PATCH form", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "00A2FF",
      });

      expect(result.success).toBe(true);
      expect(result.data?.color).toBe("#00A2FF");
    });

    it("keeps a #RRGGBB color unchanged while parsing", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "#00A2FF",
      });

      expect(result.success).toBe(true);
      expect(result.data?.color).toBe("#00A2FF");
    });

    it("rejects invalid colors in both the bare and # prefixed forms", () => {
      const short = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "#00A2F",
      });
      const long = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "#00A2FF1",
      });
      const shortBare = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "00A2F",
      });
      const longBare = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "00A2FF1",
      });
      const nonHex = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "#GGG222",
      });
      const nonHexBare = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "GGG222",
      });

      expect(short.success).toBe(false);
      expect(long.success).toBe(false);
      expect(shortBare.success).toBe(false);
      expect(longBare.success).toBe(false);
      expect(nonHex.success).toBe(false);
      expect(nonHexBare.success).toBe(false);
    });

    it("rejects a color with a bare non-hex value", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        color: "GGG222",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["color"]);
    });
  });

  describe("visibility", () => {
    it("accepts public and private", () => {
      expect(
        projectGeneralInfoFormSchema.safeParse({
          ...basePayload,
          visibility: "public",
        }).success,
      ).toBe(true);
      expect(
        projectGeneralInfoFormSchema.safeParse({
          ...basePayload,
          visibility: "private",
        }).success,
      ).toBe(true);
    });

    it("rejects other values", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        visibility: "internal",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["visibility"]);
    });
  });

  describe("defaultBillableForTasks", () => {
    it("accepts booleans", () => {
      expect(
        projectGeneralInfoFormSchema.safeParse({
          ...basePayload,
          defaultBillableForTasks: true,
        }).success,
      ).toBe(true);
      expect(
        projectGeneralInfoFormSchema.safeParse({
          ...basePayload,
          defaultBillableForTasks: false,
        }).success,
      ).toBe(true);
    });

    it("rejects non-boolean values", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        defaultBillableForTasks: "true",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([
        "defaultBillableForTasks",
      ]);
    });
  });

  describe("timeRoundingStepMinutes", () => {
    it("maps the inherit sentinel 0 to null", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        timeRoundingStepMinutes: 0,
      });

      expect(result.success).toBe(true);
      expect(result.data?.timeRoundingStepMinutes).toBeNull();
    });

    it("accepts the concrete rounding steps", () => {
      for (const step of [1, 5, 10, 15, 30, 60]) {
        const result = projectGeneralInfoFormSchema.safeParse({
          ...basePayload,
          timeRoundingStepMinutes: step,
        });

        expect(result.success).toBe(true);
        expect(result.data?.timeRoundingStepMinutes).toBe(step);
      }
    });

    it("accepts any integer step within the shared schema bounds", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        timeRoundingStepMinutes: 20,
      });

      expect(result.success).toBe(true);
      expect(result.data?.timeRoundingStepMinutes).toBe(20);
    });

    it("passes a stored null through", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        timeRoundingStepMinutes: null,
      });

      expect(result.success).toBe(true);
      expect(result.data?.timeRoundingStepMinutes).toBeNull();
    });

    it("rejects steps outside the shared schema bounds", () => {
      const tooLarge = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        timeRoundingStepMinutes: 90,
      });
      const tooSmall = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        timeRoundingStepMinutes: -5,
      });
      const fractional = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        timeRoundingStepMinutes: 2.5,
      });

      expect(tooLarge.success).toBe(false);
      expect(tooSmall.success).toBe(false);
      expect(fractional.success).toBe(false);
    });

    it("rejects non-numeric values", () => {
      const result = projectGeneralInfoFormSchema.safeParse({
        ...basePayload,
        timeRoundingStepMinutes: "30",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([
        "timeRoundingStepMinutes",
      ]);
    });
  });
});

describe("projectEditFormSchema", () => {
  const editPayload = {
    managerUserId: "user-2",
    memberIds: ["user-3", "user-4"],
  };

  it("parses the assignments-only payload", () => {
    const result = projectEditFormSchema.safeParse(editPayload);

    expect(result.success).toBe(true);
    expect(result.data).toEqual(editPayload);
  });

  it.each([null, undefined])(
    "accepts a %s managerUserId",
    (managerUserId) => {
      const result = projectEditFormSchema.safeParse({
        managerUserId,
        memberIds: [],
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.managerUserId).toBe(managerUserId);
      }
    },
  );

  it("rejects a payload without memberIds", () => {
    const result = projectEditFormSchema.safeParse({
      managerUserId: "user-2",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["memberIds"]);
  });

  it("rejects non-string member ids", () => {
    const result = projectEditFormSchema.safeParse({
      ...editPayload,
      memberIds: ["user-3", 4],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["memberIds", 1]);
  });

  it("drops the removed general-info fields from the parsed payload", () => {
    const result = projectEditFormSchema.safeParse({
      ...editPayload,
      name: "Ignored name",
      visibility: "private",
      defaultBillableForTasks: true,
      timeRoundingStepMinutes: 30,
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual(editPayload);
  });

  it("no longer validates the removed general-info fields", () => {
    expect(
      projectEditFormSchema.safeParse({
        ...editPayload,
        name: "",
        timeRoundingStepMinutes: -5,
        visibility: "team",
      }).success,
    ).toBe(true);
  });
});
