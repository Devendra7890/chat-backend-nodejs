import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createApp } from "../src/app.js";
import type { PrismaClient } from "../src/config/prisma.js";
import { AppError } from "../src/errors/AppError.js";
import type { MessageStore, StoredMessage } from "../src/services/message.store.js";
import {
  DEFAULT_MESSAGE_LIMIT,
  MAX_MESSAGE_LIMIT,
} from "../src/validators/chat.validator.js";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";

const SAMPLE_MESSAGES: StoredMessage[] = [
  {
    messageId: "m1",
    chatId: CHAT_ID,
    senderId: USER_A,
    text: "first",
    createdAt: "2026-04-14T10:00:00.000Z",
    editedAt: null,
    deleted: false,
  },
  {
    messageId: "m2",
    chatId: CHAT_ID,
    senderId: USER_A,
    text: "second",
    createdAt: "2026-04-14T11:00:00.000Z",
    editedAt: "2026-04-14T11:30:00.000Z",
    deleted: false,
  },
];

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
    listMessages:
      overrides?.listMessages ??
      (async () => SAMPLE_MESSAGES),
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

describe("GET /chat/:chatId/messages", () => {
  it("retrieves messages successfully", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}`,
        );
        const body = (await response.json()) as {
          success: boolean;
          data: {
            chatId: string;
            limit: number;
            messages: StoredMessage[];
          };
        };

        assert.equal(response.status, 200);
        assert.equal(body.success, true);
        assert.equal(body.data.chatId, CHAT_ID);
        assert.deepEqual(body.data.messages, SAMPLE_MESSAGES);
        assert.equal(body.data.messages[0]?.createdAt, "2026-04-14T10:00:00.000Z");
        assert.equal(body.data.messages[1]?.editedAt, "2026-04-14T11:30:00.000Z");
      },
    );
  });

  it("defaults limit to 50", async () => {
    let seenLimit: number | undefined;
    const messageStore = createMockMessageStore({
      listMessages: async (input) => {
        seenLimit = input.limit;
        return SAMPLE_MESSAGES;
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}`,
        );
        const body = (await response.json()) as {
          data: { limit: number };
        };

        assert.equal(response.status, 200);
        assert.equal(seenLimit, DEFAULT_MESSAGE_LIMIT);
        assert.equal(body.data.limit, DEFAULT_MESSAGE_LIMIT);
      },
    );
  });

  it("applies a custom limit", async () => {
    let seenLimit: number | undefined;
    const messageStore = createMockMessageStore({
      listMessages: async (input) => {
        seenLimit = input.limit;
        return SAMPLE_MESSAGES.slice(0, 1);
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}&limit=1`,
        );
        const body = (await response.json()) as {
          data: { limit: number; messages: StoredMessage[] };
        };

        assert.equal(response.status, 200);
        assert.equal(seenLimit, 1);
        assert.equal(body.data.limit, 1);
        assert.equal(body.data.messages.length, 1);
      },
    );
  });

  it("allows the maximum limit of 100", async () => {
    let seenLimit: number | undefined;
    const messageStore = createMockMessageStore({
      listMessages: async (input) => {
        seenLimit = input.limit;
        return [];
      },
    });

    await withServer(
      { prisma: createMockPrisma(), messageStore },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}&limit=${MAX_MESSAGE_LIMIT}`,
        );
        const body = (await response.json()) as {
          data: { limit: number };
        };

        assert.equal(response.status, 200);
        assert.equal(seenLimit, MAX_MESSAGE_LIMIT);
        assert.equal(body.data.limit, MAX_MESSAGE_LIMIT);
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
          `${baseUrl}/chat/not-a-uuid/messages?userId=${USER_A}`,
        );
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 400);
        assert.equal(body.error.code, "VALIDATION_ERROR");
      },
    );
  });

  it("rejects invalid limit", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore(),
      },
      async (baseUrl) => {
        const zero = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}&limit=0`,
        );
        assert.equal(zero.status, 400);

        const tooHigh = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}&limit=101`,
        );
        assert.equal(tooHigh.status, 400);

        const notNumber = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}&limit=abc`,
        );
        const body = (await notNumber.json()) as {
          error: { code: string };
        };
        assert.equal(notNumber.status, 400);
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
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}`,
        );
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 404);
        assert.equal(body.error.code, "CHAT_NOT_FOUND");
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
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}`,
        );
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 403);
        assert.equal(body.error.code, "FORBIDDEN_NOT_A_MEMBER");
      },
    );
  });

  it("returns an empty messages array when none exist", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore({
          listMessages: async () => [],
        }),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}`,
        );
        const body = (await response.json()) as {
          data: { messages: StoredMessage[] };
        };

        assert.equal(response.status, 200);
        assert.deepEqual(body.data.messages, []);
      },
    );
  });

  it("returns 502 when Firestore read fails", async () => {
    await withServer(
      {
        prisma: createMockPrisma(),
        messageStore: createMockMessageStore({
          listMessages: async () => {
            throw new AppError(
              502,
              "MESSAGE_STORE_FAILED",
              "Failed to read messages from Firestore",
            );
          },
        }),
      },
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/chat/${CHAT_ID}/messages?userId=${USER_A}`,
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
