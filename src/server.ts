import "dotenv/config";
import { db } from "./config/firebase.js";
import { prisma } from "./config/prisma.js";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 5000);

const app = createApp({ prisma, firestore: db });

app.listen(port, () => {
  console.log(`Chat backend listening on port ${port}`);
});
