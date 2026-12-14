import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createApp } from "../src/app.js";
import type { PrismaClient } from "../src/config/prisma.js";
import type { UserChatSummary } from "../src/services/chat.service.js";
import type { MessageStore } from "../src/services/message.store.js";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CHAT_1 = "11111111-1111-4111-8111-111111111111";
const CHAT_2 = "22222222-2222-4222-8222-222222222222";

type MockPrisma = {
  user: {
    findUnique: (...args: unknown[]) => Promise<unknown>;
    findMany: (...args: unknown[]) => Promise<unknown>;
  };
  chat: {
    findUnique: (...args: unknown[]) => Promise<unknown>;
    findMany: (...args: unknown[]) => Promise<unknown>;
    create: (...args: unknown[]) => Promise<unknown>;
  };
  chatMember: {
    findUnique: (...args: unknown[]) => Promise<unknown>;
  };
  $transaction: <T>(fn: (tx: MockPrisma) => Promise<T>) => Promise<T>;
};

function createMockPrisma(overrides?: {
  userFindUnique?: MockPrisma["user"]["findUnique"];
  chatFindMany?: MockPrisma["chat"]["findMany"];
}): MockPrisma {
  const mock: MockPrisma = {
    user: {
      findUnique:
        overrides?.userFindUnique ?? (async () => ({ id: USER_A })),
      findMany: async () => [],
    },
    chat: {
      findUnique: async () => null,
      findMany: overrides?.chatFindMany ?? (async () => []),
      create: async () => {
        throw new Error("create should not be called");
      },
    },
    chatMember: {
      findUnique: async () => null,
    },
    async $transaction(fn) {
      return fn(mock);
    },
  };
  return mock;
}

function createMockMessageStore(): MessageStore {
  return {
    createMessage: async () => {
      throw new Error("Firestore should not be used for list chats");
    },
    listMessages: async () => {
      throw new Error("Firestore should not be used for list chats");
    },
    getMessage: async () => {
      throw new Error("Firestore should not be used for list chats");
    },
    markMessageRead: async () => {
      throw new Error("Firestore should not be used for list chats");
    },
    updateLastSeen: async () => {
      throw new Error("Firestore should not be used for list chats");
    },
  };
}

const noopFirestore = {
  collection: () => {
    throw new Error("Firestore should not be used for list chats");
  },
  runTransaction: async () => {
    throw new Error("Firestore should not be used for list chats");
  },
};

async function withServer(
  prisma: MockPrisma,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createApp({
    prisma: prisma as unknown as PrismaClient,
    firestore: noopFirestore,
    messageStore: createMockMessageStore(),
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

describe("GET /user/:userId/chats", () => {
  it("lists chats successfully", async () => {
    const prisma = createMockPrisma({
      chatFindMany: async () => [
        {
          id: CHAT_1,
          createdAt: new Date("2026-04-14T10:00:00.000Z"),
          updatedAt: new Date("2026-04-14T12:00:00.000Z"),
          members: [{ userId: USER_A }, { userId: USER_B }],
        },
      ],
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/user/${USER_A}/chats`);
      const body = (await response.json()) as {
        success: boolean;
        data: { userId: string; chats: UserChatSummary[] };
      };

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data.userId, USER_A);
      assert.equal(body.data.chats.length, 1);
      assert.equal(body.data.chats[0]?.chatId, CHAT_1);
      assert.deepEqual(body.data.chats[0]?.members, [USER_A, USER_B]);
      assert.equal(body.data.chats[0]?.createdAt, "2026-04-14T10:00:00.000Z");
      assert.equal(body.data.chats[0]?.updatedAt, "2026-04-14T12:00:00.000Z");
    });
  });

  it("returns an empty chats array when the user has no chats", async () => {
    await withServer(createMockPrisma(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/user/${USER_A}/chats`);
      const body = (await response.json()) as {
        data: { chats: UserChatSummary[] };
      };

      assert.equal(response.status, 200);
      assert.deepEqual(body.data.chats, []);
    });
  });

  it("rejects an invalid UUID", async () => {
    await withServer(createMockPrisma(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/user/not-a-uuid/chats`);
      const body = (await response.json()) as {
        error: { code: string };
      };

      assert.equal(response.status, 400);
      assert.equal(body.error.code, "VALIDATION_ERROR");
    });
  });

  it("returns 404 when the user is missing", async () => {
    await withServer(
      createMockPrisma({
        userFindUnique: async () => null,
      }),
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/user/${USER_A}/chats`);
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 404);
        assert.equal(body.error.code, "USER_NOT_FOUND");
      },
    );
  });

  it("returns multiple chats", async () => {
    const prisma = createMockPrisma({
      chatFindMany: async () => [
        {
          id: CHAT_2,
          createdAt: new Date("2026-04-13T10:00:00.000Z"),
          updatedAt: new Date("2026-04-14T15:00:00.000Z"),
          members: [{ userId: USER_A }, { userId: USER_C }],
        },
        {
          id: CHAT_1,
          createdAt: new Date("2026-04-12T10:00:00.000Z"),
          updatedAt: new Date("2026-04-14T11:00:00.000Z"),
          members: [{ userId: USER_A }, { userId: USER_B }],
        },
      ],
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/user/${USER_A}/chats`);
      const body = (await response.json()) as {
        data: { chats: UserChatSummary[] };
      };

      assert.equal(response.status, 200);
      assert.equal(body.data.chats.length, 2);
      assert.equal(body.data.chats[0]?.chatId, CHAT_2);
      assert.equal(body.data.chats[1]?.chatId, CHAT_1);
    });
  });

  it("includes correct member IDs for each chat", async () => {
    const prisma = createMockPrisma({
      chatFindMany: async () => [
        {
          id: CHAT_1,
          createdAt: new Date("2026-04-14T10:00:00.000Z"),
          updatedAt: new Date("2026-04-14T12:00:00.000Z"),
          members: [{ userId: USER_B }, { userId: USER_A }],
        },
      ],
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/user/${USER_A}/chats`);
      const body = (await response.json()) as {
        data: { chats: UserChatSummary[] };
      };

      assert.deepEqual(body.data.chats[0]?.members, [USER_B, USER_A]);
      assert.ok(body.data.chats[0]?.members.includes(USER_A));
      assert.ok(body.data.chats[0]?.members.includes(USER_B));
    });
  });

  it("orders chats newest-first by updatedAt", async () => {
    let orderBy: unknown;
    const prisma = createMockPrisma({
      chatFindMany: async (args) => {
        orderBy = (args as { orderBy?: unknown }).orderBy;
        return [
          {
            id: CHAT_2,
            createdAt: new Date("2026-04-10T00:00:00.000Z"),
            updatedAt: new Date("2026-04-14T20:00:00.000Z"),
            members: [{ userId: USER_A }, { userId: USER_C }],
          },
          {
            id: CHAT_1,
            createdAt: new Date("2026-04-11T00:00:00.000Z"),
            updatedAt: new Date("2026-04-14T10:00:00.000Z"),
            members: [{ userId: USER_A }, { userId: USER_B }],
          },
        ];
      },
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/user/${USER_A}/chats`);
      const body = (await response.json()) as {
        data: { chats: UserChatSummary[] };
      };

      assert.equal(response.status, 200);
      assert.deepEqual(orderBy, { updatedAt: "desc" });
      assert.deepEqual(
        body.data.chats.map((chat) => chat.chatId),
        [CHAT_2, CHAT_1],
      );
      assert.ok(
        body.data.chats[0]!.updatedAt > body.data.chats[1]!.updatedAt,
      );
    });
  });

  it("returns 500 when the database fails", async () => {
    await withServer(
      createMockPrisma({
        userFindUnique: async () => {
          throw new Error("connection refused");
        },
      }),
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/user/${USER_A}/chats`);
        const body = (await response.json()) as {
          error: { code: string };
        };

        assert.equal(response.status, 500);
        assert.equal(body.error.code, "DATABASE_ERROR");
      },
    );
  });
});
