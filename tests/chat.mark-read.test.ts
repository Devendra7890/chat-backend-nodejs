import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createApp } from "../src/app.js";
import type { PrismaClient } from "../src/config/prisma.js";
import { AppError } from "../src/errors/AppError.js";
import type {
  MessageStore,
  StoredMessage,
  StoredReadReceipt,
} from "../src/services/message.store.js";

const SENDER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const READER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";
const MESSAGE_ID = "msg_abc123XYZ";
const READ_AT = "2026-04-14T12:00:00.000Z";

const SAMPLE_MESSAGE: StoredMessage = {
  messageId: MESSAGE_ID,
  chatId: CHAT_ID,
  senderId: SENDER_ID,
  text: "Hello!",
  createdAt: "2026-04-14T11:00:00.000Z",
  editedAt: null,
  deleted: false,
};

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
    getMessage: overrides?.getMessage ?? (async () => SAMPLE_MESSAGE),
    markMessageRead:
      overrides?.markMessageRead ??
      (async (input): Promise<StoredReadReceipt> => ({
        chatId: input.chatId,
        messageId: input.messageId,
        userId: input.userId,
        readAt: READ_AT,
        created: true,
      })),
    updateLastSeen: overrides?.updateLastSeen ?? (async () => {
      throw new Error("updateLastSeen should not be called");
    }),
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

describe("POST /chat/:chatId/message/:messageId/read", () => {
  it("marks a message as read successfully", async () => {
    let stored: unknown;
    const messageStore = createMockMessageStore({
      markMessageRead: async (input) => {
        stored = input;
        return {
          chatId: input.chatId,
          messageId: input.messageId,
          userId: input.userId,
          readAt: READ_AT,
          created: true,
        };
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        const body = (await response.json()) as {
          success: boolean;
          data: StoredReadReceipt;
        };

        assert.equal(response.status, 200);
        assert.equal(body.success, true);
        assert.equal(body.data.chatId, CHAT_ID);
        assert.equal(body.data.messageId, MESSAGE_ID);
        assert.equal(body.data.userId, READER_ID);
        assert.equal(body.data.readAt, READ_AT);
        assert.equal(body.data.created, true);
        assert.deepEqual(stored, {
          chatId: CHAT_ID,
          messageId: MESSAGE_ID,
          userId: READER_ID,
        });
      },
    );
  });

  it("rejects invalid IDs", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const badChat = await fetch(
          `${baseUrl}/chat/not-a-uuid/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        assert.equal(badChat.status, 400);

        const badMessage = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/bad@id/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        assert.equal(badMessage.status, 400);

        const badUser = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: "bad-user" }),
          },
        );
        const body = (await badUser.json()) as {
          error: { code: string };
        };
        assert.equal(badUser.status, 400);
        assert.equal(body.error.code, "VALIDATION_ERROR");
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
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 403);
        assert.equal(body.error.code, "FORBIDDEN_NOT_A_MEMBER");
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
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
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
          getMessage: async () => null,
        }),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 404);
        assert.equal(body.error.code, "MESSAGE_NOT_FOUND");
      },
    );
  });

  it("prevents marking your own message as read", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: SENDER_ID }),
          },
        );
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 403);
        assert.equal(body.error.code, "FORBIDDEN_OWN_MESSAGE");
      },
    );
  });

  it("is idempotent for duplicate reads", async () => {
    let markCalls = 0;
    const messageStore = createMockMessageStore({
      markMessageRead: async (input) => {
        markCalls += 1;
        return {
          chatId: input.chatId,
          messageId: input.messageId,
          userId: input.userId,
          readAt: READ_AT,
          created: markCalls === 1,
        };
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const first = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        const firstBody = (await first.json()) as {
          data: StoredReadReceipt;
        };

        const second = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        const secondBody = (await second.json()) as {
          data: StoredReadReceipt;
        };

        assert.equal(first.status, 200);
        assert.equal(second.status, 200);
        assert.equal(firstBody.data.readAt, READ_AT);
        assert.equal(secondBody.data.readAt, READ_AT);
        assert.equal(firstBody.data.created, true);
        assert.equal(secondBody.data.created, false);
        assert.equal(markCalls, 2);
      },
    );
  });

  it("returns 502 when Firestore fails", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore({
          markMessageRead: async () => {
            throw new AppError(
              502,
              "MESSAGE_STORE_FAILED",
              "Failed to store read receipt in Firestore",
            );
          },
        }),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/message/${MESSAGE_ID}/read`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: READER_ID }),
          },
        );
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 502);
        assert.equal(body.error.code, "MESSAGE_STORE_FAILED");
      },
    );
  });
});
