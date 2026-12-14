import { Router } from "express";
import type { ChatController } from "../controllers/chat.controller.js";
import { validateParams } from "../middleware/validate.js";
import { userIdParamsSchema } from "../validators/user.validator.js";

export function createUserRouter(chatController: ChatController): Router {
  const router = Router();

  router.get(
    "/:userId/chats",
    validateParams(userIdParamsSchema),
    (req, res, next) => {
      void chatController.listUserChats(req, res).catch(next);
    },
  );

  return router;
}
