import "dotenv/config";
import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import {
  applicationDefault,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

/**
 * Resolves GOOGLE_APPLICATION_CREDENTIALS to an absolute path.
 * Relative paths are resolved from the process working directory.
 */
function resolveCredentialsPath(rawPath: string): string {
  return isAbsolute(rawPath) ? rawPath : resolve(process.cwd(), rawPath);
}

/**
 * Initializes the Firebase Admin app using Application Default Credentials
 * (GOOGLE_APPLICATION_CREDENTIALS pointing at a local service account JSON).
 *
 * Never logs credential file contents or private keys.
 */
function initializeFirebaseApp(): App {
  const existingApps = getApps();
  if (existingApps.length > 0) {
    const app = existingApps[0];
    if (!app) {
      throw new Error("Firebase initialization failed: existing app list was unexpectedly empty.");
    }
    return app;
  }

  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();

  if (!credentialsPath) {
    throw new Error(
      "Firebase initialization failed: GOOGLE_APPLICATION_CREDENTIALS is not set. " +
        "Set it to the local path of your Firebase service account JSON file " +
        "(see .env.example).",
    );
  }

  const absoluteCredentialsPath = resolveCredentialsPath(credentialsPath);

  if (!existsSync(absoluteCredentialsPath)) {
    throw new Error(
      "Firebase initialization failed: service account file not found. " +
        "Ensure GOOGLE_APPLICATION_CREDENTIALS points to an existing JSON file.",
    );
  }

  // ADC reads this env var; use an absolute path for consistent resolution.
  process.env.GOOGLE_APPLICATION_CREDENTIALS = absoluteCredentialsPath;

  try {
    return initializeApp({
      credential: applicationDefault(),
    });
  } catch {
    // Avoid surfacing raw SDK errors that might include file paths or partial secrets.
    throw new Error(
      "Firebase initialization failed: could not load Application Default Credentials. " +
        "Verify the service account JSON is valid and the service account can access Firestore.",
    );
  }
}

const firebaseApp: App = initializeFirebaseApp();

/** Shared Firestore database instance for the Chat Backend. */
const db: Firestore = getFirestore(firebaseApp);

export { firebaseApp, db };
export type { App, Firestore };
