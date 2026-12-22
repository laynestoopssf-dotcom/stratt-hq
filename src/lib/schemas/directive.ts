import { z } from "zod";
import { Constants } from "@/types/database";

export const directiveSchema = z.object({
  directive: z.string().trim().min(3, "Directive is too short").max(2000),
  workspace_id: z.enum(Constants.public.Enums.workspace_slug).optional(),
  skill_id: z.string().regex(/^[a-z0-9_]+$/).optional(),
});

export type Directive = z.infer<typeof directiveSchema>;

export const criticRequestSchema = z.object({
  task_id: z.uuid(),
});
