import { z } from "zod";

/** Reasonable upper bound for a single chat message. */
export const MAX_MESSAGE_LENGTH = 4000;

export const createChatSchema = z
  .object({
    userAId: z.uuid("userAId must be a valid UUID"),
    userBId: z.uuid("userBId must be a valid UUID"),
  })
  .strict()
  .refine((data) => data.userAId !== data.userBId, {
    message: "Cannot create a chat with yourself",
    path: ["userBId"],
  });

export type CreateChatInput = z.infer<typeof createChatSchema>;

export const chatIdParamsSchema = z
  .object({
    chatId: z.uuid("chatId must be a valid UUID"),
  })
  .strict();

export type ChatIdParams = z.infer<typeof chatIdParamsSchema>;

export const sendMessageSchema = z
  .object({
    senderId: z.uuid("senderId must be a valid UUID"),
    text: z
      .string()
      .trim()
      .min(1, "text must not be empty")
      .max(
        MAX_MESSAGE_LENGTH,
        `text must be at most ${MAX_MESSAGE_LENGTH} characters`,
      ),
  })
  .strict();

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const DEFAULT_MESSAGE_LIMIT = 50;
export const MAX_MESSAGE_LIMIT = 100;

export const getMessagesQuerySchema = z
  .object({
    userId: z.uuid("userId must be a valid UUID"),
    limit: z.coerce
      .number()
      .int("limit must be an integer")
      .positive("limit must be a positive integer")
      .max(
        MAX_MESSAGE_LIMIT,
        `limit must be at most ${MAX_MESSAGE_LIMIT}`,
      )
      .default(DEFAULT_MESSAGE_LIMIT),
  })
  .strict();

export type GetMessagesQuery = z.infer<typeof getMessagesQuerySchema>;

export const markMessageReadParamsSchema = z
  .object({
    chatId: z.uuid("chatId must be a valid UUID"),
    messageId: z
      .string()
      .trim()
      .min(1, "messageId is required")
      .max(128, "messageId is too long")
      .regex(
        /^[A-Za-z0-9_-]+$/,
        "messageId contains invalid characters",
      ),
  })
  .strict();

export type MarkMessageReadParams = z.infer<typeof markMessageReadParamsSchema>;

export const markMessageReadSchema = z
  .object({
    userId: z.uuid("userId must be a valid UUID"),
  })
  .strict();

export type MarkMessageReadInput = z.infer<typeof markMessageReadSchema>;

export const updateLastSeenSchema = z
  .object({
    userId: z.uuid("userId must be a valid UUID"),
    messageId: z
      .string()
      .trim()
      .min(1, "messageId is required")
      .max(128, "messageId is too long")
      .regex(
        /^[A-Za-z0-9_-]+$/,
        "messageId contains invalid characters",
      ),
  })
  .strict();

export type UpdateLastSeenInput = z.infer<typeof updateLastSeenSchema>;
