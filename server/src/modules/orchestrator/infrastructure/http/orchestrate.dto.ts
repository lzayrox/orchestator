import { z } from "zod";

export const OrchestrateBodySchema = z.object({
  userGoal: z.string().min(1),
  repoPath: z.string().min(1),
  routerId: z.string().optional(),
  plannerId: z.string().optional(),
  isolateWithoutGit: z.boolean().optional(),
  requireApproval: z.boolean().optional(),
});

export type OrchestrateBodyDto = z.infer<typeof OrchestrateBodySchema>;
