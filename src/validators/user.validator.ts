import { z } from "zod";

export const userIdParamsSchema = z
  .object({
    userId: z.uuid("userId must be a valid UUID"),
  })
  .strict();

export type UserIdParams = z.infer<typeof userIdParamsSchema>;
