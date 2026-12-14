import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import { Prisma } from "../generated/prisma/client.js";
import { createApp } from "../src/app.js";
import type { PrismaClient } from "../src/config/prisma.js";
import { normalizeUserPair } from "../src/services/chat.service.js";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";

type MockPrisma = {
  user: {
    findMany: (...args: unknown[]) => Promise<unknown>;
  };
  chat: {
    findUnique: (...args: unknown[]) => Promise<unknown>;
    create: (...args: unknown[]) => Promise<unknown>;
  };
  $transaction: <T>(fn: (tx: MockPrisma) => Promise<T>) => Promise<T>;
};

function createMockPrisma(overrides?: Partial<{
  findMany: MockPrisma["user"]["findMany"];
  findUnique: MockPrisma["chat"]["findUnique"];
  create: MockPrisma["chat"]["create"];
}>): MockPrisma {
  const mock: MockPrisma = {
    user: {
      findMany:
        overrides?.findMany ??
        (async () => [{ id: USER_A }, { id: USER_B }]),
    },
    chat: {
      findUnique: overrides?.findUnique ?? (async () => null),
      create:
        overrides?.create ??
        (async () => ({ id: CHAT_ID })),
    },
    async $transaction(fn) {
      return fn(mock);
    },
  };
  return mock;
}

const noopFirestore = {
  collection: () => {
    throw new Error("Firestore should not be used in create-chat tests");
  },
  runTransaction: async () => {
    throw new Error("Firestore should not be used in create-chat tests");
  },
};

async function withServer(
  prisma: MockPrisma,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createApp({
    prisma: prisma as unknown as PrismaClient,
    firestore: noopFirestore,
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

describe("POST /chat/create", () => {
  it("creates a new chat and two members when none exists", async () => {
    let createArgs: unknown;
    const prisma = createMockPrisma({
      create: async (args) => {
        createArgs = args;
        return { id: CHAT_ID };
      },
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/chat/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userAId: USER_B, userBId: USER_A }),
      });
      const body = (await response.json()) as {
        success: boolean;
        data: { chatId: string; created: boolean };
      };

      assert.equal(response.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.chatId, CHAT_ID);
      assert.equal(body.data.created, true);

      const pair = normalizeUserPair(USER_B, USER_A);
      assert.deepEqual(
        (createArgs as { data: { userAId: string; userBId: string; members: { create: { userId: string }[] } } })
          .data.userAId,
        pair.userAId,
      );
      assert.deepEqual(
        (createArgs as { data: { members: { create: { userId: string }[] } } }).data
          .members.create,
        [{ userId: pair.userAId }, { userId: pair.userBId }],
      );
    });
  });

  it("returns the existing chatId when the pair already has a chat", async () => {
    const prisma = createMockPrisma({
      findUnique: async () => ({ id: CHAT_ID }),
      create: async () => {
        throw new Error("create should not be called");
      },
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/chat/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userAId: USER_A, userBId: USER_B }),
      });
      const body = (await response.json()) as {
        success: boolean;
        data: { chatId: string; created: boolean };
      };

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data.chatId, CHAT_ID);
      assert.equal(body.data.created, false);
    });
  });

  it("rejects invalid input (missing / invalid UUIDs)", async () => {
    const prisma = createMockPrisma();

    await withServer(prisma, async (baseUrl) => {
      const missing = await fetch(`${baseUrl}/chat/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userAId: USER_A }),
      });
      assert.equal(missing.status, 400);

      const invalid = await fetch(`${baseUrl}/chat/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userAId: "not-a-uuid", userBId: USER_B }),
      });
      assert.equal(invalid.status, 400);

      const invalidBody = (await invalid.json()) as {
        success: boolean;
        error: { code: string };
      };
      assert.equal(invalidBody.success, false);
      assert.equal(invalidBody.error.code, "VALIDATION_ERROR");
    });
  });

  it("rejects self-chat requests", async () => {
    const prisma = createMockPrisma();

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/chat/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userAId: USER_A, userBId: USER_A }),
      });
      const body = (await response.json()) as {
        success: boolean;
        error: { code: string; message: string };
      };

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.error.code, "VALIDATION_ERROR");
      assert.match(body.error.message, /Invalid request data/i);
    });
  });

  it("returns 404 when one or both users are missing", async () => {
    const prisma = createMockPrisma({
      findMany: async () => [{ id: USER_A }],
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/chat/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userAId: USER_A, userBId: USER_C }),
      });
      const body = (await response.json()) as {
        success: boolean;
        error: { code: string };
      };

      assert.equal(response.status, 404);
      assert.equal(body.success, false);
      assert.equal(body.error.code, "USERS_NOT_FOUND");
    });
  });

  it("retries and returns existing chat on unique constraint race (P2002)", async () => {
    let findUniqueCalls = 0;
    const prisma = createMockPrisma({
      findUnique: async () => {
        findUniqueCalls += 1;
        if (findUniqueCalls === 1) {
          return null;
        }
        return { id: CHAT_ID };
      },
      create: async () => {
        throw new Prisma.PrismaClientKnownRequestError(
          "Unique constraint failed",
          {
            code: "P2002",
            clientVersion: "6.19.0",
            meta: { target: ["userAId", "userBId"] },
          },
        );
      },
    });

    await withServer(prisma, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/chat/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userAId: USER_A, userBId: USER_B }),
      });
      const body = (await response.json()) as {
        success: boolean;
        data: { chatId: string; created: boolean };
      };

      assert.equal(response.status, 200);
      assert.equal(body.data.chatId, CHAT_ID);
      assert.equal(body.data.created, false);
      assert.ok(findUniqueCalls >= 2);
    });
  });
});

describe("normalizeUserPair", () => {
  it("orders IDs lexicographically", () => {
    assert.deepEqual(normalizeUserPair(USER_B, USER_A), {
      userAId: USER_A,
      userBId: USER_B,
    });
    assert.deepEqual(normalizeUserPair(USER_A, USER_B), {
      userAId: USER_A,
      userBId: USER_B,
    });
  });
});
