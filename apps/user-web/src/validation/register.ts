import {
  completeRegistrationRequestSchema,
  registerRequestSchema,
} from "@gitiempo/shared";
import { PASSWORD_MIN_LENGTH } from "@gitiempo/web-shared";
import { z } from "zod";

export const registerFormSchema = registerRequestSchema.extend({
  email: z.string().trim().min(1, "Enter your work email.").email(
    "Enter a valid work email address.",
  ),
});

export type RegisterFormValues = z.output<typeof registerFormSchema>;
export type RegisterFormInputValues = z.input<typeof registerFormSchema>;

export const registerFormInitialValues: RegisterFormInputValues = {
  email: "",
};

export const registerCompleteFormSchema = completeRegistrationRequestSchema
  .omit({ token: true })
  .extend({
    confirmPassword: z.string().min(1, "Confirm your password."),
    fullName: z.string().trim().min(1, "Enter your full name.").max(
      255,
      "Full name must be 255 characters or fewer.",
    ),
    ownerAcknowledgement: z.boolean().pipe(
      z.literal(true, "Accept the workspace owner responsibility to continue."),
    ),
    password: z.string().min(1, "Enter a password.").min(
      PASSWORD_MIN_LENGTH,
      "Choose a password with at least 8 characters.",
    ),
    workspaceName: z
      .string()
      .trim()
      .min(1, "Enter your workspace name.")
      .max(255, "Workspace name must be 255 characters or fewer."),
  })
  .superRefine((values, ctx) => {
    if (values.password !== values.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        message: "Passwords do not match.",
        path: ["confirmPassword"],
      });
    }
  });

export type RegisterCompleteFormValues = z.output<
  typeof registerCompleteFormSchema
>;
export type RegisterCompleteFormInputValues = z.input<
  typeof registerCompleteFormSchema
>;

export const registerCompleteFormInitialValues: RegisterCompleteFormInputValues =
  {
    confirmPassword: "",
    fullName: "",
    ownerAcknowledgement: false,
    password: "",
    workspaceName: "",
  };
