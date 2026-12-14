import type { Request, Response } from "express";
import type { ChatService } from "../services/chat.service.js";
import type {
  ChatIdParams,
  CreateChatInput,
  GetMessagesQuery,
  MarkMessageReadInput,
  MarkMessageReadParams,
  SendMessageInput,
  UpdateLastSeenInput,
} from "../validators/chat.validator.js";
import type { UserIdParams } from "../validators/user.validator.js";

export function createChatController(chatService: ChatService) {
  async function createOrGetChat(req: Request, res: Response): Promise<void> {
    const input = req.body as CreateChatInput;
    const result = await chatService.createOrGetChat(input);

    const statusCode = result.created ? 201 : 200;
    res.status(statusCode).json({
      success: true,
      data: {
        chatId: result.chatId,
        created: result.created,
      },
    });
  }

  async function sendMessage(req: Request, res: Response): Promise<void> {
    const { chatId } = req.params as ChatIdParams;
    const body = req.body as SendMessageInput;
    const message = await chatService.sendMessage({
      chatId,
      senderId: body.senderId,
      text: body.text,
    });

    res.status(201).json({
      success: true,
      data: message,
    });
  }

  async function getMessages(req: Request, res: Response): Promise<void> {
    const { chatId } = req.params as ChatIdParams;
    const query = res.locals.validatedQuery as GetMessagesQuery;
    const result = await chatService.getMessages({
      chatId,
      userId: query.userId,
      limit: query.limit,
    });

    res.status(200).json({
      success: true,
      data: {
        chatId,
        limit: result.limit,
        messages: result.messages,
      },
    });
  }

  async function markMessageRead(req: Request, res: Response): Promise<void> {
    const params = req.params as MarkMessageReadParams;
    const body = req.body as MarkMessageReadInput;
    const receipt = await chatService.markMessageRead({
      chatId: params.chatId,
      messageId: params.messageId,
      userId: body.userId,
    });

    res.status(200).json({
      success: true,
      data: receipt,
    });
  }

  async function updateLastSeen(req: Request, res: Response): Promise<void> {
    const { chatId } = req.params as ChatIdParams;
    const body = req.body as UpdateLastSeenInput;
    const lastSeen = await chatService.updateLastSeen({
      chatId,
      userId: body.userId,
      messageId: body.messageId,
    });

    res.status(200).json({
      success: true,
      data: lastSeen,
    });
  }

  async function listUserChats(req: Request, res: Response): Promise<void> {
    const { userId } = req.params as UserIdParams;
    const chats = await chatService.listUserChats(userId);

    res.status(200).json({
      success: true,
      data: {
        userId,
        chats,
      },
    });
  }

  return {
    createOrGetChat,
    sendMessage,
    getMessages,
    markMessageRead,
    updateLastSeen,
    listUserChats,
  };
}

export type ChatController = ReturnType<typeof createChatController>;
