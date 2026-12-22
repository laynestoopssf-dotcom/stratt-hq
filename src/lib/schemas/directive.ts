import { z } from "zod";
import { Constants } from "@/types/database";

export const directiveSchema = z.object({
  text: z.string().trim().min(3, "Directive is too short").max(2000),
  workspace_id: z.enum(Constants.public.Enums.workspace_slug).optional(),
  skill_name: z.string().regex(/^[a-z0-9_]+$/).optional(),
});

export type Directive = z.infer<typeof directiveSchema>;
