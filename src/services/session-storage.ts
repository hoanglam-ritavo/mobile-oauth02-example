import { isExpoGoLink, RITA_CALLBACK_URI } from "../constants/config";
import { isExpiry, isRecord, isToken, isUuid } from "./auth-service";
import { isAuthorizationCode, isVerifier } from "./oauth-flow";

export interface StoredSession {
  version: 3;
  refreshToken: string;
  userId: string;
  refreshExpiresAt: string;
  backendOrigin: string;
}
interface AttemptFields {
  version: 3;
  attemptId: string;
  state: string;
  verifier: string;
  expiresAt: string;
  backendOrigin: string;
  callbackUri: string;
}
export interface StoredWaitingAttempt extends AttemptFields {
  phase: "waiting";
}
export interface StoredCompletion extends AttemptFields {
  phase: "completing";
  code: string;
  deadline: number;
  retryAt: number;
}
export type StoredAttempt = StoredWaitingAttempt | StoredCompletion;
export interface KeyStorage {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export const SESSION_KEY = "app_backend_session_v3";
// Keep the existing key so an in-flight native attempt survives the record upgrade.
export const ATTEMPT_KEY = "rita_login_attempt_v1";
const LEGACY_KEYS = ["app_backend_session_v2", "rita_session_v1", "oauth_access_token", "oauth_refresh_token"];

function isOrigin(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === "https:" || url.protocol === "http:");
  } catch {
    return false;
  }
}

export function createSessionStorage(storage: KeyStorage) {
  async function remove(keys: string[]) {
    const results = await Promise.allSettled(keys.map(key => storage.deleteItemAsync(key)));
    if (results.some(result => result.status === "rejected")) throw new Error("Unable to clear secure storage.");
  }
  async function load<T>(key: string, parse: (data: unknown) => T | null): Promise<T | null> {
    const raw = await storage.getItemAsync(key);
    if (raw === null) return null;
    let result: T | null = null;
    try {
      result = parse(JSON.parse(raw));
    } catch {
      // Remove an unreadable record before allowing a new session.
    }
    if (result === null) await storage.deleteItemAsync(key);
    return result;
  }

  return {
    async migrate() {
      const values = await Promise.all(LEGACY_KEYS.map(key => storage.getItemAsync(key)));
      await remove(LEGACY_KEYS.filter((_key, index) => values[index] !== null));
    },
    loadSession: () => load<StoredSession>(SESSION_KEY, data => {
      if (!isRecord(data) || data.version !== 3 || !isToken(data.refreshToken) ||
          !isUuid(data.userId) || !isExpiry(data.refreshExpiresAt) || !isOrigin(data.backendOrigin)) return null;
      const { refreshToken, userId, refreshExpiresAt, backendOrigin } = data;
      return { version: 3, refreshToken, userId, refreshExpiresAt, backendOrigin };
    }),
    saveSession({ refreshToken, userId, refreshExpiresAt, backendOrigin }: StoredSession) {
      return storage.setItemAsync(SESSION_KEY, JSON.stringify({ version: 3, refreshToken, userId, refreshExpiresAt, backendOrigin }));
    },
    loadAttempt: () => load<StoredAttempt>(ATTEMPT_KEY, data => {
      if (!isRecord(data) || (data.version !== 1 && data.version !== 2 && data.version !== 3) ||
          !isUuid(data.attemptId) || !isToken(data.state) ||
          !isVerifier(data.verifier) || !isExpiry(data.expiresAt) || !isOrigin(data.backendOrigin)) return null;
      const callbackUri = data.version === 1 ? RITA_CALLBACK_URI : data.callbackUri;
      if (typeof callbackUri !== "string" ||
          (callbackUri !== RITA_CALLBACK_URI && !isExpoGoLink(callbackUri, "redirect"))) return null;
      const { attemptId, state, verifier, expiresAt, backendOrigin } = data;
      const fields: AttemptFields = { version: 3, attemptId, state, verifier, expiresAt, backendOrigin, callbackUri };
      if (data.version !== 3 || data.phase === "waiting") return { ...fields, phase: "waiting" };
      const { code, deadline, retryAt } = data;
      if (data.phase !== "completing" || !isAuthorizationCode(code) ||
          typeof deadline !== "number" || !Number.isSafeInteger(deadline) ||
          deadline <= 0 || deadline > Date.parse(expiresAt) ||
          typeof retryAt !== "number" || !Number.isSafeInteger(retryAt) ||
          retryAt < 0 || retryAt > deadline) return null;
      return { ...fields, phase: "completing", code, deadline, retryAt };
    }),
    saveAttempt(attempt: StoredAttempt) {
      const { phase, attemptId, state, verifier, expiresAt, backendOrigin, callbackUri } = attempt;
      const fields = { version: 3, phase, attemptId, state, verifier, expiresAt, backendOrigin, callbackUri };
      const data = phase === "completing"
        ? { ...fields, code: attempt.code, deadline: attempt.deadline, retryAt: attempt.retryAt }
        : fields;
      return storage.setItemAsync(ATTEMPT_KEY, JSON.stringify(data));
    },
    clearAttempt: () => storage.deleteItemAsync(ATTEMPT_KEY),
    clear: () => remove([SESSION_KEY, ATTEMPT_KEY, ...LEGACY_KEYS]),
  };
}
export type SessionStorage = ReturnType<typeof createSessionStorage>;
