import { z } from "zod";
import {
  createProjectSchema,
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
 * Field rules mirror the creation form and the shared contracts:
 * description/color follow projectDescriptionSchema and the PATCH color
 * regex; empty description/color and the rounding inherit sentinel 0
 * resolve to null, so the parsed input maps onto the updateProject PATCH.
 */
export const projectGeneralInfoFormSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(255),
  description: z
    .union([z.literal("").transform(() => null), z.string().max(2000)])
    .nullable()
    .optional(),
  color: z
    .union([
      z.literal("").transform(() => null),
      z.string().regex(/^#[0-9A-Fa-f]{6}$/),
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

export type ProjectGeneralInfoFormInput = z.infer<
  typeof projectGeneralInfoFormSchema
>;

export const memberAssignFormSchema = z.object({
  projectIds: z.array(z.string()),
});

export type MemberAssignFormInput = z.infer<typeof memberAssignFormSchema>;
