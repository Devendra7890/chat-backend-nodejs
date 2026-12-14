import {
  FieldValue,
  type Firestore,
  type Timestamp,
} from "firebase-admin/firestore";
import { AppError } from "../errors/AppError.js";

export interface StoredMessage {
  messageId: string;
  chatId: string;
  senderId: string;
  text: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
}

export interface StoredReadReceipt {
  chatId: string;
  messageId: string;
  userId: string;
  readAt: string;
  created: boolean;
}

export interface StoredLastSeen {
  chatId: string;
  userId: string;
  messageId: string;
  lastSeenAt: string;
  updated: boolean;
}

/**
 * Narrow Firestore surface used for chat messages so tests can mock easily.
 */
export type MessageFirestore = Pick<Firestore, "collection" | "runTransaction">;

function toIso(value: unknown): string {
  if (
    value !== null &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as Timestamp).toDate === "function"
  ) {
    return (value as Timestamp).toDate().toISOString();
  }
  if (typeof value === "string") {
    return value;
  }
  return new Date().toISOString();
}

function toIsoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return toIso(value);
}

function toMillis(value: unknown): number {
  if (
    value !== null &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (value as Timestamp).toMillis === "function"
  ) {
    return (value as Timestamp).toMillis();
  }
  if (
    value !== null &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as Timestamp).toDate === "function"
  ) {
    return (value as Timestamp).toDate().getTime();
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function mapMessageDoc(
  chatId: string,
  messageId: string,
  data: Record<string, unknown> | undefined,
): StoredMessage | null {
  if (!data) {
    return null;
  }

  const deleted = Boolean(data.deleted);
  if (deleted) {
    return null;
  }

  const senderId = data.senderId;
  const text = data.text;
  if (typeof senderId !== "string" || typeof text !== "string") {
    return null;
  }

  return {
    messageId,
    chatId,
    senderId,
    text,
    createdAt: toIso(data.createdAt),
    editedAt: toIsoOrNull(data.editedAt),
    deleted: false,
  };
}

function storeFailed(message: string): AppError {
  return new AppError(502, "MESSAGE_STORE_FAILED", message);
}

export function createMessageStore(db: MessageFirestore) {
  async function createMessage(input: {
    chatId: string;
    senderId: string;
    text: string;
  }): Promise<StoredMessage> {
    const messageRef = db
      .collection("chats")
      .doc(input.chatId)
      .collection("messages")
      .doc();

    try {
      await messageRef.set({
        senderId: input.senderId,
        text: input.text,
        createdAt: FieldValue.serverTimestamp(),
        editedAt: null,
        deleted: false,
      });

      const snapshot = await messageRef.get();

      return {
        messageId: messageRef.id,
        chatId: input.chatId,
        senderId: input.senderId,
        text: input.text,
        createdAt: toIso(snapshot.get("createdAt")),
        editedAt: null,
        deleted: false,
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw storeFailed("Failed to store message in Firestore");
    }
  }

  async function listMessages(input: {
    chatId: string;
    limit: number;
  }): Promise<StoredMessage[]> {
    try {
      const snapshot = await db
        .collection("chats")
        .doc(input.chatId)
        .collection("messages")
        .where("deleted", "==", false)
        .orderBy("createdAt", "asc")
        .limit(input.limit)
        .get();

      const messages: StoredMessage[] = [];
      for (const doc of snapshot.docs) {
        const mapped = mapMessageDoc(
          input.chatId,
          doc.id,
          doc.data() as Record<string, unknown> | undefined,
        );
        if (mapped) {
          messages.push(mapped);
        }
      }
      return messages;
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw storeFailed("Failed to read messages from Firestore");
    }
  }

  async function getMessage(input: {
    chatId: string;
    messageId: string;
  }): Promise<StoredMessage | null> {
    try {
      const snapshot = await db
        .collection("chats")
        .doc(input.chatId)
        .collection("messages")
        .doc(input.messageId)
        .get();

      if (!snapshot.exists) {
        return null;
      }

      return mapMessageDoc(
        input.chatId,
        snapshot.id,
        snapshot.data() as Record<string, unknown> | undefined,
      );
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw storeFailed("Failed to read message from Firestore");
    }
  }

  async function markMessageRead(input: {
    chatId: string;
    messageId: string;
    userId: string;
  }): Promise<StoredReadReceipt> {
    const receiptRef = db
      .collection("chats")
      .doc(input.chatId)
      .collection("messages")
      .doc(input.messageId)
      .collection("readReceipts")
      .doc(input.userId);

    try {
      const existing = await receiptRef.get();
      if (existing.exists) {
        const data = existing.data() as Record<string, unknown> | undefined;
        return {
          chatId: input.chatId,
          messageId: input.messageId,
          userId: input.userId,
          readAt: toIso(data?.readAt),
          created: false,
        };
      }

      // create() fails if the doc already exists — preserves original readAt.
      await receiptRef.create({
        userId: input.userId,
        readAt: FieldValue.serverTimestamp(),
      });

      const created = await receiptRef.get();
      return {
        chatId: input.chatId,
        messageId: input.messageId,
        userId: input.userId,
        readAt: toIso(created.get("readAt")),
        created: true,
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      // Concurrent create: another request wrote the receipt first.
      try {
        const raced = await receiptRef.get();
        if (raced.exists) {
          const data = raced.data() as Record<string, unknown> | undefined;
          return {
            chatId: input.chatId,
            messageId: input.messageId,
            userId: input.userId,
            readAt: toIso(data?.readAt),
            created: false,
          };
        }
      } catch (readError) {
        if (readError instanceof AppError) {
          throw readError;
        }
      }

      throw storeFailed("Failed to store read receipt in Firestore");
    }
  }

  async function updateLastSeen(input: {
    chatId: string;
    userId: string;
    messageId: string;
  }): Promise<StoredLastSeen> {
    const chatRef = db.collection("chats").doc(input.chatId);
    const messageRef = chatRef.collection("messages").doc(input.messageId);
    const lastSeenRef = chatRef.collection("lastSeen").doc(input.userId);

    try {
      const result = await db.runTransaction(
        async (
          tx,
        ): Promise<
          | { kind: "unchanged"; lastSeenAt: string }
          | { kind: "updated" }
        > => {
          const messageSnap = await tx.get(messageRef);
          if (!messageSnap.exists) {
            throw new AppError(
              404,
              "MESSAGE_NOT_FOUND",
              "Message was not found",
            );
          }

          const messageData = messageSnap.data() as
            | Record<string, unknown>
            | undefined;
          if (!messageData || Boolean(messageData.deleted)) {
            throw new AppError(
              404,
              "MESSAGE_NOT_FOUND",
              "Message was not found",
            );
          }

          const newCreatedAt = messageData.createdAt;
          const lastSeenSnap = await tx.get(lastSeenRef);

          if (lastSeenSnap.exists) {
            const existingData = lastSeenSnap.data() as
              | Record<string, unknown>
              | undefined;
            const previousMessageId = existingData?.messageId;

            if (
              typeof previousMessageId === "string" &&
              previousMessageId === input.messageId
            ) {
              return {
                kind: "unchanged",
                lastSeenAt: toIso(existingData?.lastSeenAt),
              };
            }

            if (typeof previousMessageId === "string") {
              const previousMessageRef = chatRef
                .collection("messages")
                .doc(previousMessageId);
              const previousSnap = await tx.get(previousMessageRef);

              if (previousSnap.exists) {
                const previousCreatedAt = previousSnap.get("createdAt");
                if (toMillis(newCreatedAt) <= toMillis(previousCreatedAt)) {
                  throw new AppError(
                    409,
                    "LAST_SEEN_CANNOT_MOVE_BACKWARD",
                    "Cannot move last-seen to an older or equal message",
                  );
                }
              }
            }
          }

          tx.set(lastSeenRef, {
            userId: input.userId,
            messageId: input.messageId,
            lastSeenAt: FieldValue.serverTimestamp(),
          });

          return { kind: "updated" };
        },
      );

      if (result.kind === "unchanged") {
        return {
          chatId: input.chatId,
          userId: input.userId,
          messageId: input.messageId,
          lastSeenAt: result.lastSeenAt,
          updated: false,
        };
      }

      const saved = await lastSeenRef.get();
      return {
        chatId: input.chatId,
        userId: input.userId,
        messageId: input.messageId,
        lastSeenAt: toIso(saved.get("lastSeenAt")),
        updated: true,
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw storeFailed("Failed to update last-seen in Firestore");
    }
  }

  return {
    createMessage,
    listMessages,
    getMessage,
    markMessageRead,
    updateLastSeen,
  };
}

export type MessageStore = ReturnType<typeof createMessageStore>;
