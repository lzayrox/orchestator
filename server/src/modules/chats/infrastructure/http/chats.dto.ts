import { z } from "zod";

export const ListChatsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListChatsQueryDto = z.infer<typeof ListChatsQuerySchema>;

export const ChatStreamBodySchema = z.object({
  chatId: z.string().min(1).optional(),
  modelId: z.string().min(1, "modelId is required"),
  message: z.string().trim().min(1, "message is required"),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .optional(),
  reasoningEffort: z.enum(["low", "medium", "high"]).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).optional(),
  systemPrompt: z.string().optional(),
  temporary: z.boolean().optional(),
});

export type ChatStreamBodyDto = z.infer<typeof ChatStreamBodySchema>;
