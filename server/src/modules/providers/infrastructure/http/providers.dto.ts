import { z } from "zod";

const OptionalBooleanQuery = z
  .enum(["true", "false"])
  .transform((value) => value === "true")
  .optional();

export const ListProvidersQuerySchema = z.object({
  group: z.string().min(1).optional(),
  available: OptionalBooleanQuery,
  canPlan: OptionalBooleanQuery,
  canWork: OptionalBooleanQuery,
});

export type ListProvidersQueryDto = z.infer<typeof ListProvidersQuerySchema>;
