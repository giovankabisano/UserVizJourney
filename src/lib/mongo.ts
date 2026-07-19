import { MongoClient, type Collection, type Document, ReadPreference } from "mongodb";

// Connection is set at RUNTIME from the Connect page (or from env, if provided). The URI/creds live
// only in server memory — never sent to the browser, never written to disk.
interface Cfg {
  uri: string;
  db: string;
  collection: string;
}

// Back the connection on globalThis: Next.js may load route handlers in separate module scopes /
// re-evaluate on HMR, so a plain module-level singleton isn't shared across routes. globalThis is
// one per process and shared by all of them.
const g = globalThis as unknown as { __jitsuConn?: { client: MongoClient | null; cfg: Cfg | null } };
g.__jitsuConn ??= { client: null, cfg: null };
const state = g.__jitsuConn;

function makeClient(uri: string): MongoClient {
  return new MongoClient(uri, {
    readPreference: ReadPreference.SECONDARY_PREFERRED,
    // VPN link is slow/flaky — give the handshake room, retry transient read failures.
    serverSelectionTimeoutMS: 20000,
    connectTimeoutMS: 20000,
    socketTimeoutMS: 60000,
    retryReads: true,
    maxPoolSize: 5,
  });
}

/** Connect (or reconnect) to a MongoDB. Validates with a ping. Throws on failure. */
export async function connect(uri: string, db: string, collection: string): Promise<void> {
  const next = makeClient(uri);
  await next.connect();
  // validate the target collection is reachable
  await next.db(db).collection(collection).findOne({}, { projection: { _id: 1 }, maxTimeMS: 8000 });
  // swap in only after success
  if (state.client) await state.client.close().catch(() => {});
  state.client = next;
  state.cfg = { uri, db, collection };
}

async function ensureConnected(): Promise<void> {
  if (state.client && state.cfg) return;
  // fall back to env if it was provided
  const uri = process.env.MONGODB_URI;
  if (uri) {
    await connect(
      uri,
      process.env.JITSU_DB || "jitsu_db",
      process.env.JITSU_COLLECTION || "tracker_v2",
    );
    return;
  }
  throw new Error("Not connected — open the Connect page and enter the MongoDB URI first.");
}

export async function trackerCollection(): Promise<Collection<Document>> {
  await ensureConnected();
  return state.client!.db(state.cfg!.db).collection(state.cfg!.collection);
}

export function status(): { connected: boolean; db?: string; collection?: string } {
  if (state.client && state.cfg) {
    return { connected: true, db: state.cfg.db, collection: state.cfg.collection };
  }
  return { connected: false };
}

/** Status, attempting a lazy env-based connect first (so env, if present, auto-connects). */
export async function statusOrEnv(): Promise<ReturnType<typeof status>> {
  try {
    await ensureConnected();
  } catch {
    /* no env / connect failed → remain disconnected, UI shows Connect page */
  }
  return status();
}

export function maxTimeMs(): number {
  return Number(process.env.QUERY_MAX_TIME_MS || 15000);
}
