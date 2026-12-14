# Chat Backend

## Project Overview

This backend provides REST APIs for 1:1 chat between users. It supports creating or retrieving a chat, sending and retrieving messages, marking messages as read, updating last-seen state, and listing a user’s chats.

Relational data lives in MySQL (via Prisma). Message content, read receipts, and last-seen data live in Firebase Firestore.

## Tech Stack

- Node.js
- Express.js
- TypeScript
- MySQL
- Prisma ORM 6.19.0
- Firebase Firestore
- Firebase Admin SDK
- Zod

## Features

- Create or get a 1:1 chat
- Send messages
- Get messages with a pagination limit
- Mark messages as read
- Update last-seen message
- List user chats

## Database Architecture

**MySQL (Prisma)**

- `User` — application users
- `Chat` — 1:1 chat between two users
- `ChatMember` — membership linking users to chats

**Firebase Firestore**

- Messages — `chats/{chatId}/messages/{messageId}`
- Read receipts — `chats/{chatId}/messages/{messageId}/readReceipts/{userId}`
- Last seen — `chats/{chatId}/lastSeen/{userId}`

## Project Setup

### Prerequisites

- Node.js
- MySQL 8.0
- A Firebase project with Firestore enabled
- A local Firebase service account JSON file

### Installation

```bash
npm install
npm run prisma:generate
npm run dev
```

The server listens on the port set in `.env` (default `5000`).

## Environment Configuration

1. Copy the example env file:

```bash
cp .env.example .env
```

2. Fill in your local values. Required variables:

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | MySQL connection string for Prisma |
| `PORT` | HTTP server port (default `5000`) |
| `NODE_ENV` | Runtime environment (for example `development`) |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to the local Firebase service account JSON |

Place the service account file under `credentials/` (for example `./credentials/serviceAccountKey.json`). Do not commit that file.

## Database Setup

1. Create a MySQL database that matches the database name in `DATABASE_URL`.
2. Apply Prisma migrations:

```bash
npx prisma migrate dev
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/chat/create` | Create or return an existing 1:1 chat. Body: `userAId`, `userBId`. |
| `POST` | `/chat/:chatId/message/send` | Send a message. Body: `senderId`, `text`. |
| `GET` | `/chat/:chatId/messages` | Get messages. Query: `userId` (required), `limit` (optional, default `50`, max `100`). |
| `POST` | `/chat/:chatId/message/:messageId/read` | Mark a message as read. Body: `userId`. |
| `POST` | `/chat/:chatId/lastseen` | Update last-seen message. Body: `userId`, `messageId`. |
| `GET` | `/user/:userId/chats` | List chats for a user. |

Also available: `GET /health` for a basic health check.

## Postman Collection

A ready-made collection is available at `postman/Chat-Backend.postman_collection.json`.

1. In Postman, choose **Import** and select that file.
2. Set the collection variable `baseUrl` to `http://localhost:5000`.
3. Set valid values for `userAId`, `userBId`, `userId`, `senderId`, `chatId`, and `messageId` (use real MySQL user/chat UUIDs and a Firestore message id from send-message responses).
4. Start the server with `npm run dev`, then run the six requests in the collection:
   - Create or Get Chat
   - Send Message
   - Get Messages
   - Mark Message Read
   - Update Last Seen
   - List User Chats

## Testing

```bash
npm test
npm run build
```

## Security Notes

- Never commit `.env` to GitHub.
- Never commit the `credentials/` folder or Firebase service account JSON files.
- Keep secrets out of source control; use `.env.example` as a template only.
