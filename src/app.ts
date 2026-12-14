import cors from "cors";
import express, { type Express } from "express";
import type { PrismaClient } from "./config/prisma.js";
import { createChatController } from "./controllers/chat.controller.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createChatRouter } from "./routes/chat.routes.js";
import { createUserRouter } from "./routes/user.routes.js";
import { createChatService } from "./services/chat.service.js";
import {
  createMessageStore,
  type MessageFirestore,
  type MessageStore,
} from "./services/message.store.js";

export interface CreateAppOptions {
  prisma: PrismaClient;
  firestore: MessageFirestore;
  /** Optional override for tests. */
  messageStore?: MessageStore;
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();

  app.use(cors());
  app.use(express.json());

  const messageStore =
    options.messageStore ?? createMessageStore(options.firestore);
  const chatService = createChatService(options.prisma, messageStore);
  const chatController = createChatController(chatService);

  app.get("/health", (_req, res) => {
    res.status(200).json({ success: true, data: { status: "ok" } });
  });

  app.use("/chat", createChatRouter(chatController));
  app.use("/user", createUserRouter(chatController));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
