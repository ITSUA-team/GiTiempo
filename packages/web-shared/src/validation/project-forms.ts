import { z } from "zod";
import {
  createProjectSchema,
  projectColorSchema,
  projectDescriptionSchema,
  roundingStepMinutesSchema,
} from "@gitiempo/shared";

/**
 * Form-level schema accepting 0 (inherit sentinel) alongside 1–60.
 * PrimeVue Select cannot match null as a selected option value,
 * so forms use 0 internally and convert to null at the submit boundary.
 */
const formRoundingStepSchema = z.union([
  z.literal(0),
  roundingStepMinutesSchema,
]);

// Re-export for use in forms — name field gets a user-friendly message
export const createProjectFormSchema = createProjectSchema.extend({
  name: z.string().trim().min(1, "Project name is required").max(255),
  managerUserId: z.string().nullable().optional(),
  timeRoundingStepMinutes: formRoundingStepSchema.nullable().optional(),
});

export type CreateProjectFormInput = z.infer<typeof createProjectFormSchema>;

export const importProjectFormSchema = createProjectFormSchema.extend({
  name: z.string().optional(),
});

export type ImportProjectFormInput = z.infer<typeof importProjectFormSchema>;

// Assignments-only inline form for the Projects row expansion (design D12):
// general information is edited on the project settings page instead.
export const projectEditFormSchema = z.object({
  managerUserId: z.string().nullable().optional(),
  memberIds: z.array(z.string()),
});

export type ProjectEditFormInput = z.infer<typeof projectEditFormSchema>;

/**
 * General-info form for the project settings page (design D12).
 * Field rules mirror the shared contracts (`createProjectSchema` /
 * `updateProjectSchema` in packages/shared): description reuses
 * `projectDescriptionSchema` and the color branches reuse
 * `projectColorSchema`, plus a bare-hex branch because PrimeVue
 * ColorPicker emits hex without the `#` prefix. Empty description/color
 * and the rounding inherit sentinel 0 resolve to null, so the parsed
 * input maps onto the updateProject PATCH.
 */
export const projectGeneralInfoFormSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(255),
  description: z
    .union([z.literal("").transform(() => null), projectDescriptionSchema])
    .nullable()
    .optional(),
  color: z
    .union([
      z.literal("").transform(() => null),
      projectColorSchema,
      z
        .string()
        .regex(/^[0-9A-Fa-f]{6}$/)
        .transform((value) => `#${value}`),
    ])
    .nullable()
    .optional(),
  visibility: z.enum(["public", "private"]),
  defaultBillableForTasks: z.boolean(),
  timeRoundingStepMinutes: formRoundingStepSchema
    .transform((value) => (value === 0 ? null : value))
    .nullable()
    .optional(),
});

// Form-model side: pre-transform inputs (the empty string, the 0 inherit
// sentinel, and a bare ColorPicker hex) rather than the parsed PATCH shape.
export type ProjectGeneralInfoFormInput = z.input<
  typeof projectGeneralInfoFormSchema
>;

export const memberAssignFormSchema = z.object({
  projectIds: z.array(z.string()),
});

export type MemberAssignFormInput = z.infer<typeof memberAssignFormSchema>;
