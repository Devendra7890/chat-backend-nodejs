import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createApp } from "../src/app.js";
import type { PrismaClient } from "../src/config/prisma.js";
import { AppError } from "../src/errors/AppError.js";
import type { MessageStore, StoredMessage } from "../src/services/message.store.js";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";
const MESSAGE_ID = "22222222-2222-4222-8222-222222222222";
const CREATED_AT = "2026-04-14T12:00:00.000Z";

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
    createMessage:
      overrides?.createMessage ??
      (async (input): Promise<StoredMessage> => ({
        messageId: MESSAGE_ID,
        chatId: input.chatId,
        senderId: input.senderId,
        text: input.text,
        createdAt: CREATED_AT,
        editedAt: null,
        deleted: false,
      })),
    listMessages: overrides?.listMessages ?? (async () => []),
    getMessage: overrides?.getMessage ?? (async () => null),
    markMessageRead: overrides?.markMessageRead ?? (async () => {
      throw new Error("markMessageRead should not be called");
    }),
    updateLastSeen: overrides?.updateLastSeen ?? (async () => {
      throw new Error("updateLastSeen should not be called");
    }),
  };
}

const noopFirestore = {
  collection: () => {
    throw new Error("Direct Firestore access should not be used when messageStore is injected");
  },
  runTransaction: async () => {
    throw new Error("Direct Firestore access should not be used when messageStore is injected");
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

describe("POST /chat/:chatId/message/send", () => {
  it("sends a message successfully", async () => {
    let stored: unknown;
    const messageStore = createMockMessageStore({
      createMessage: async (input) => {
        stored = input;
        return {
          messageId: MESSAGE_ID,
          chatId: input.chatId,
          senderId: input.senderId,
          text: input.text,
          createdAt: CREATED_AT,
          editedAt: null,
          deleted: false,
        };
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              senderId: USER_A,
              text: "  Hello!  ",
            }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          data: StoredMessage;
        };

        assert.equal(response.status, 201);
        assert.equal(body.success, true);
        assert.equal(body.data.messageId, MESSAGE_ID);
        assert.equal(body.data.chatId, CHAT_ID);
        assert.equal(body.data.senderId, USER_A);
        assert.equal(body.data.text, "Hello!");
        assert.equal(body.data.createdAt, CREATED_AT);
        assert.equal(body.data.editedAt, null);
        assert.equal(body.data.deleted, false);
        assert.deepEqual(stored, {
          chatId: CHAT_ID,
          senderId: USER_A,
          text: "Hello!",
        });
      },
    );
  });

  it("rejects invalid chatId", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/not-a-uuid/message/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ senderId: USER_A, text: "Hello!" }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          error: { code: string };
        };

        assert.equal(response.status, 400);
        assert.equal(body.success, false);
        assert.equal(body.error.code, "VALIDATION_ERROR");
      },
    );
  });

  it("rejects invalid senderId", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ senderId: "bad-id", text: "Hello!" }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          error: { code: string };
        };

        assert.equal(response.status, 400);
        assert.equal(body.error.code, "VALIDATION_ERROR");
      },
    );
  });

  it("rejects empty message text", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ senderId: USER_A, text: "   " }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          error: { code: string };
        };

        assert.equal(response.status, 400);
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
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ senderId: USER_A, text: "Hello!" }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          error: { code: string };
        };

        assert.equal(response.status, 404);
        assert.equal(body.error.code, "CHAT_NOT_FOUND");
      },
    );
  });

  it("returns 403 when the sender is not a chat member", async () => {
    await withServer(
      {
        prisma: createMockPrisma({
          memberFindUnique: async () => null,
        }),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ senderId: USER_B, text: "Hello!" }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          error: { code: string };
        };

        assert.equal(response.status, 403);
        assert.equal(body.error.code, "FORBIDDEN_NOT_A_MEMBER");
      },
    );
  });

  it("returns 502 when Firestore write fails", async () => {
    const messageStore = createMockMessageStore({
      createMessage: async () => {
        throw new AppError(
          502,
          "MESSAGE_STORE_FAILED",
          "Failed to store message in Firestore",
        );
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ senderId: USER_A, text: "Hello!" }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          error: { code: string };
        };

        assert.equal(response.status, 502);
        assert.equal(body.error.code, "MESSAGE_STORE_FAILED");
      },
    );
  });
});
