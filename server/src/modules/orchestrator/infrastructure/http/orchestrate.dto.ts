import { z } from "zod";

export const OrchestrateBodySchema = z.object({
  sessionId: z.string().min(1).max(128).optional(),
  userGoal: z.string().min(1).max(20_000),
  repoPath: z.string().min(1).max(1_024),
  routerId: z.string().optional(),
  plannerId: z.string().optional(),
  isolateWithoutGit: z.boolean().optional(),
  requireApproval: z.boolean().optional(),
});

export type OrchestrateBodyDto = z.infer<typeof OrchestrateBodySchema>;
