import { Router } from "express";
import type { ChatController } from "../controllers/chat.controller.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validate.js";
import {
  chatIdParamsSchema,
  createChatSchema,
  getMessagesQuerySchema,
  markMessageReadParamsSchema,
  markMessageReadSchema,
  sendMessageSchema,
  updateLastSeenSchema,
} from "../validators/chat.validator.js";

export function createChatRouter(chatController: ChatController): Router {
  const router = Router();

  router.post(
    "/create",
    validateBody(createChatSchema),
    (req, res, next) => {
      void chatController.createOrGetChat(req, res).catch(next);
    },
  );

  router.post(
    "/:chatId/message/send",
    validateParams(chatIdParamsSchema),
    validateBody(sendMessageSchema),
    (req, res, next) => {
      void chatController.sendMessage(req, res).catch(next);
    },
  );

  router.get(
    "/:chatId/messages",
    validateParams(chatIdParamsSchema),
    validateQuery(getMessagesQuerySchema),
    (req, res, next) => {
      void chatController.getMessages(req, res).catch(next);
    },
  );

  router.post(
    "/:chatId/message/:messageId/read",
    validateParams(markMessageReadParamsSchema),
    validateBody(markMessageReadSchema),
    (req, res, next) => {
      void chatController.markMessageRead(req, res).catch(next);
    },
  );

  router.post(
    "/:chatId/lastseen",
    validateParams(chatIdParamsSchema),
    validateBody(updateLastSeenSchema),
    (req, res, next) => {
      void chatController.updateLastSeen(req, res).catch(next);
    },
  );

  return router;
}
