import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createApp } from "../src/app.js";
import type { PrismaClient } from "../src/config/prisma.js";
import { AppError } from "../src/errors/AppError.js";
import type {
  MessageStore,
  StoredLastSeen,
} from "../src/services/message.store.js";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";
const MESSAGE_OLD = "msg_old_001";
const MESSAGE_NEW = "msg_new_002";
const LAST_SEEN_AT = "2026-04-14T12:00:00.000Z";

type MockPrisma = {
  chat: {
    findUnique: (...args: unknown[]) => Promise<unknown>;
  };
  chatMember: {
    findUnique: (...args: unknown[]) => Promise<unknown>;
  };
  user: {
    findMany: (...args: unknown[]) => Promise<unknown>;
  };
  $transaction: <T>(fn: (tx: MockPrisma) => Promise<T>) => Promise<T>;
};

function createMockPrisma(overrides?: {
  chatFindUnique?: MockPrisma["chat"]["findUnique"];
  memberFindUnique?: MockPrisma["chatMember"]["findUnique"];
}): MockPrisma {
  const mock: MockPrisma = {
    chat: {
      findUnique:
        overrides?.chatFindUnique ?? (async () => ({ id: CHAT_ID })),
    },
    chatMember: {
      findUnique:
        overrides?.memberFindUnique ?? (async () => ({ id: "member-1" })),
    },
    user: {
      findMany: async () => [],
    },
    async $transaction(fn) {
      return fn(mock);
    },
  };
  return mock;
}

function createMockMessageStore(
  overrides?: Partial<MessageStore>,
): MessageStore {
  return {
    createMessage: overrides?.createMessage ?? (async () => {
      throw new Error("createMessage should not be called");
    }),
    listMessages: overrides?.listMessages ?? (async () => []),
    getMessage: overrides?.getMessage ?? (async () => null),
    markMessageRead: overrides?.markMessageRead ?? (async () => {
      throw new Error("markMessageRead should not be called");
    }),
    updateLastSeen:
      overrides?.updateLastSeen ??
      (async (input): Promise<StoredLastSeen> => ({
        chatId: input.chatId,
        userId: input.userId,
        messageId: input.messageId,
        lastSeenAt: LAST_SEEN_AT,
        updated: true,
      })),
  };
}

const noopFirestore = {
  collection: () => {
    throw new Error(
      "Direct Firestore access should not be used when messageStore is injected",
    );
  },
  runTransaction: async () => {
    throw new Error(
      "Direct Firestore access should not be used when messageStore is injected",
    );
  },
};

async function withServer(
  options: {
    prisma: MockPrisma;
    messageStore?: MessageStore;
  },
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createApp({
    prisma: options.prisma as unknown as PrismaClient,
    firestore: noopFirestore,
    ...(options.messageStore !== undefined
      ? { messageStore: options.messageStore }
      : {}),
  });
  const server: Server = createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe("POST /chat/:chatId/lastseen", () => {
  it("updates last seen successfully", async () => {
    let stored: unknown;
    const messageStore = createMockMessageStore({
      updateLastSeen: async (input) => {
        stored = input;
        return {
          chatId: input.chatId,
          userId: input.userId,
          messageId: input.messageId,
          lastSeenAt: LAST_SEEN_AT,
          updated: true,
        };
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_NEW,
          }),
        });
        const body = (await response.json()) as {
          success: boolean;
          data: StoredLastSeen;
        };

        assert.equal(response.status, 200);
        assert.equal(body.success, true);
        assert.equal(body.data.chatId, CHAT_ID);
        assert.equal(body.data.userId, USER_ID);
        assert.equal(body.data.messageId, MESSAGE_NEW);
        assert.equal(body.data.lastSeenAt, LAST_SEEN_AT);
        assert.equal(body.data.updated, true);
        assert.deepEqual(stored, {
          chatId: CHAT_ID,
          userId: USER_ID,
          messageId: MESSAGE_NEW,
        });
      },
    );
  });

  it("rejects invalid input", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const badChat = await fetch(`${baseUrl}/chat/not-a-uuid/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_NEW,
          }),
        });
        assert.equal(badChat.status, 400);

        const badBody = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: "bad-user",
            messageId: "",
          }),
        });
        const body = (await badBody.json()) as {
          error: { code: string };
        };
        assert.equal(badBody.status, 400);
        assert.equal(body.error.code, "VALIDATION_ERROR");
      },
    );
  });

  it("returns 404 when the chat does not exist", async () => {
    await withServer(
      {
        prisma: createMockPrisma({
          chatFindUnique: async () => null,
        }),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_NEW,
          }),
        });
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 404);
        assert.equal(body.error.code, "CHAT_NOT_FOUND");
      },
    );
  });

  it("returns 404 when the message does not exist", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore({
          updateLastSeen: async () => {
            throw new AppError(
              404,
              "MESSAGE_NOT_FOUND",
              "Message was not found",
            );
          },
        }),
      },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_NEW,
          }),
        });
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 404);
        assert.equal(body.error.code, "MESSAGE_NOT_FOUND");
      },
    );
  });

  it("returns 403 when the user is not a member", async () => {
    await withServer(
      {
        prisma: createMockPrisma({
          memberFindUnique: async () => null,
        }),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_NEW,
          }),
        });
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 403);
        assert.equal(body.error.code, "FORBIDDEN_NOT_A_MEMBER");
      },
    );
  });

  it("updates an existing last-seen to a newer message", async () => {
    const messageStore = createMockMessageStore({
      updateLastSeen: async (input) => ({
        chatId: input.chatId,
        userId: input.userId,
        messageId: input.messageId,
        lastSeenAt: "2026-04-14T13:00:00.000Z",
        updated: true,
      }),
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_NEW,
          }),
        });
        const body = (await response.json()) as {
          data: StoredLastSeen;
        };

        assert.equal(response.status, 200);
        assert.equal(body.data.messageId, MESSAGE_NEW);
        assert.equal(body.data.updated, true);
      },
    );
  });

  it("rejects moving last-seen backwards", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore({
          updateLastSeen: async () => {
            throw new AppError(
              409,
              "LAST_SEEN_CANNOT_MOVE_BACKWARD",
              "Cannot move last-seen to an older or equal message",
            );
          },
        }),
      },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_OLD,
          }),
        });
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 409);
        assert.equal(body.error.code, "LAST_SEEN_CANNOT_MOVE_BACKWARD");
      },
    );
  });

  it("returns 502 when Firestore fails", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore({
          updateLastSeen: async () => {
            throw new AppError(
              502,
              "MESSAGE_STORE_FAILED",
              "Failed to update last-seen in Firestore",
            );
          },
        }),
      },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/chat/${CHAT_ID}/lastseen`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: USER_ID,
            messageId: MESSAGE_NEW,
          }),
        });
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 502);
        assert.equal(body.error.code, "MESSAGE_STORE_FAILED");
      },
    );
  });
});
