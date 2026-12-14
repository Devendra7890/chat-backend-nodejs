import { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../config/prisma.js";
import { AppError } from "../errors/AppError.js";
import type {
  CreateChatInput,
  GetMessagesQuery,
  MarkMessageReadInput,
  SendMessageInput,
  UpdateLastSeenInput,
} from "../validators/chat.validator.js";
import type {
  MessageStore,
  StoredLastSeen,
  StoredMessage,
  StoredReadReceipt,
} from "./message.store.js";

export interface CreateOrGetChatResult {
  chatId: string;
  created: boolean;
}

export interface NormalizedUserPair {
  userAId: string;
  userBId: string;
}

export interface SendMessageParams extends SendMessageInput {
  chatId: string;
}

export interface GetMessagesParams extends GetMessagesQuery {
  chatId: string;
}

export interface MarkMessageReadParams extends MarkMessageReadInput {
  chatId: string;
  messageId: string;
}

export interface UpdateLastSeenParams extends UpdateLastSeenInput {
  chatId: string;
}

export interface UserChatSummary {
  chatId: string;
  members: string[];
  createdAt: string;
  updatedAt: string;
}

/** Store the lexicographically smaller UUID as userAId. */
export function normalizeUserPair(
  userAId: string,
  userBId: string,
): NormalizedUserPair {
  return userAId < userBId
    ? { userAId, userBId }
    : { userAId: userBId, userBId: userAId };
}

export function createChatService(
  prisma: PrismaClient,
  messageStore: MessageStore,
) {
  async function findChatByPair(pair: NormalizedUserPair) {
    return prisma.chat.findUnique({
      where: {
        userAId_userBId: {
          userAId: pair.userAId,
          userBId: pair.userBId,
        },
      },
    });
  }

  async function assertUsersExist(pair: NormalizedUserPair): Promise<void> {
    const users = await prisma.user.findMany({
      where: {
        id: { in: [pair.userAId, pair.userBId] },
      },
      select: { id: true },
    });

    if (users.length !== 2) {
      throw new AppError(
        404,
        "USERS_NOT_FOUND",
        "One or both users were not found",
      );
    }
  }

  async function createChatWithMembers(
    pair: NormalizedUserPair,
  ): Promise<string> {
    const chat = await prisma.$transaction(async (tx) => {
      return tx.chat.create({
        data: {
          userAId: pair.userAId,
          userBId: pair.userBId,
          members: {
            create: [{ userId: pair.userAId }, { userId: pair.userBId }],
          },
        },
        select: { id: true },
      });
    });

    return chat.id;
  }

  async function createOrGetChat(
    input: CreateChatInput,
  ): Promise<CreateOrGetChatResult> {
    const pair = normalizeUserPair(input.userAId, input.userBId);

    await assertUsersExist(pair);

    const existing = await findChatByPair(pair);
    if (existing) {
      return { chatId: existing.id, created: false };
    }

    try {
      const chatId = await createChatWithMembers(pair);
      return { chatId, created: true };
    } catch (error) {
      // Concurrent create: unique(userAId, userBId) won the race — return existing.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const raced = await findChatByPair(pair);
        if (raced) {
          return { chatId: raced.id, created: false };
        }
      }
      throw error;
    }
  }

  async function sendMessage(
    input: SendMessageParams,
  ): Promise<StoredMessage> {
    const chat = await prisma.chat.findUnique({
      where: { id: input.chatId },
      select: { id: true },
    });

    if (!chat) {
      throw new AppError(404, "CHAT_NOT_FOUND", "Chat was not found");
    }

    const membership = await prisma.chatMember.findUnique({
      where: {
        chatId_userId: {
          chatId: input.chatId,
          userId: input.senderId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new AppError(
        403,
        "FORBIDDEN_NOT_A_MEMBER",
        "Sender is not a member of this chat",
      );
    }

    return messageStore.createMessage({
      chatId: input.chatId,
      senderId: input.senderId,
      text: input.text,
    });
  }

  async function getMessages(
    input: GetMessagesParams,
  ): Promise<{ messages: StoredMessage[]; limit: number }> {
    const chat = await prisma.chat.findUnique({
      where: { id: input.chatId },
      select: { id: true },
    });

    if (!chat) {
      throw new AppError(404, "CHAT_NOT_FOUND", "Chat was not found");
    }

    const membership = await prisma.chatMember.findUnique({
      where: {
        chatId_userId: {
          chatId: input.chatId,
          userId: input.userId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new AppError(
        403,
        "FORBIDDEN_NOT_A_MEMBER",
        "User is not a member of this chat",
      );
    }

    const messages = await messageStore.listMessages({
      chatId: input.chatId,
      limit: input.limit,
    });

    return { messages, limit: input.limit };
  }

  async function markMessageRead(
    input: MarkMessageReadParams,
  ): Promise<StoredReadReceipt> {
    const chat = await prisma.chat.findUnique({
      where: { id: input.chatId },
      select: { id: true },
    });

    if (!chat) {
      throw new AppError(404, "CHAT_NOT_FOUND", "Chat was not found");
    }

    const membership = await prisma.chatMember.findUnique({
      where: {
        chatId_userId: {
          chatId: input.chatId,
          userId: input.userId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new AppError(
        403,
        "FORBIDDEN_NOT_A_MEMBER",
        "User is not a member of this chat",
      );
    }

    const message = await messageStore.getMessage({
      chatId: input.chatId,
      messageId: input.messageId,
    });

    if (!message) {
      throw new AppError(404, "MESSAGE_NOT_FOUND", "Message was not found");
    }

    if (message.senderId === input.userId) {
      throw new AppError(
        403,
        "FORBIDDEN_OWN_MESSAGE",
        "Users cannot mark their own messages as read",
      );
    }

    return messageStore.markMessageRead({
      chatId: input.chatId,
      messageId: input.messageId,
      userId: input.userId,
    });
  }

  async function updateLastSeen(
    input: UpdateLastSeenParams,
  ): Promise<StoredLastSeen> {
    const chat = await prisma.chat.findUnique({
      where: { id: input.chatId },
      select: { id: true },
    });

    if (!chat) {
      throw new AppError(404, "CHAT_NOT_FOUND", "Chat was not found");
    }

    const membership = await prisma.chatMember.findUnique({
      where: {
        chatId_userId: {
          chatId: input.chatId,
          userId: input.userId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new AppError(
        403,
        "FORBIDDEN_NOT_A_MEMBER",
        "User is not a member of this chat",
      );
    }

    return messageStore.updateLastSeen({
      chatId: input.chatId,
      userId: input.userId,
      messageId: input.messageId,
    });
  }

  async function listUserChats(userId: string): Promise<UserChatSummary[]> {
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });

      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User was not found");
      }

      // Query chats via membership — each chat appears once (no duplicates).
      const chats = await prisma.chat.findMany({
        where: {
          members: {
            some: { userId },
          },
        },
        select: {
          id: true,
          createdAt: true,
          updatedAt: true,
          members: {
            select: { userId: true },
          },
        },
        orderBy: {
          updatedAt: "desc",
        },
      });

      return chats.map((chat) => ({
        chatId: chat.id,
        members: chat.members.map((member) => member.userId),
        createdAt: chat.createdAt.toISOString(),
        updatedAt: chat.updatedAt.toISOString(),
      }));
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError(
        500,
        "DATABASE_ERROR",
        "Failed to list user chats from the database",
      );
    }
  }

  return {
    createOrGetChat,
    sendMessage,
    getMessages,
    markMessageRead,
    updateLastSeen,
    listUserChats,
    normalizeUserPair,
  };
}

export type ChatService = ReturnType<typeof createChatService>;
