import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage, type Storage } from "firebase-admin/storage";
import { buildDemoSeed } from "@/data/demoSeed";
import type {
  AgentTraceEvent,
  CampusDirectoryEntry,
  HandoffRecord,
  ItemCategory,
  ItemStatus,
  MatchCandidate,
  NotificationRecord,
  PrivateItemEvidence,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";
import { getServerConfig } from "@/services/env";
import { stripPrivateEvidence } from "@/services/piiRedactor";

export interface DetectiveStore {
  mode: "firebase" | "demo-memory";
  listPublicItems(includeRecovered?: boolean): Promise<PublicItem[]>;
  getPublicItem(id: string): Promise<PublicItem | null>;
  getPrivateEvidence(itemId: string): Promise<PrivateItemEvidence | null>;
  saveItem(publicItem: PublicItem, privateEvidence: PrivateItemEvidence): Promise<void>;
  updateItemStatus(itemId: string, status: ItemStatus): Promise<void>;
  listMatches(): Promise<MatchCandidate[]>;
  saveMatches(matches: MatchCandidate[]): Promise<void>;
  getVerificationSession(id: string): Promise<VerificationSession | null>;
  listVerificationSessions(foundItemId?: string): Promise<VerificationSession[]>;
  saveVerificationSession(session: VerificationSession): Promise<void>;
  listNotifications(recipientUid?: string): Promise<NotificationRecord[]>;
  addNotification(notification: NotificationRecord): Promise<void>;
  markNotificationRead(notificationId?: string, markAll?: boolean): Promise<void>;
  getHandoff(id: string): Promise<HandoffRecord | null>;
  listHandoffs(): Promise<HandoffRecord[]>;
  saveHandoff(handoff: HandoffRecord): Promise<void>;
  lookupDirectoryMember(
    rollOrIdNumber: string | null,
    fullName: string | null,
  ): Promise<CampusDirectoryEntry | null>;
  getFailedClaimsCount(uid: string, category: ItemCategory): Promise<number>;
  incrementFailedClaims(uid: string, category: ItemCategory): Promise<number>;
  addKarmaPoints(uid: string, points: number): Promise<number>;
  getKarmaPoints(uid: string): Promise<number>;
  addAgentTrace(event: AgentTraceEvent): Promise<void>;
  listAgentTraces(correlationId?: string): Promise<AgentTraceEvent[]>;
}

interface MemoryState {
  publicItems: Map<string, PublicItem>;
  privateEvidence: Map<string, PrivateItemEvidence>;
  matches: Map<string, MatchCandidate>;
  verifications: Map<string, VerificationSession>;
  notifications: NotificationRecord[];
  handoffs: Map<string, HandoffRecord>;
  campusDirectory: CampusDirectoryEntry[];
  failedClaims: Map<string, number>;
  karmaPoints: Map<string, number>;
  agentTraces: AgentTraceEvent[];
}

const PUBLIC_CACHE_TTL_MS = 5000;

interface PublicListCache {
  items: PublicItem[];
  expiresAt: number;
}

const globalForStore = globalThis as unknown as {
  __lfdMemoryState?: MemoryState;
  __lfdPublicCache?: Map<string, PublicListCache>;
  __lfdFirestoreSeedPromise?: Promise<void>;
};

function getPublicListCache(): Map<string, PublicListCache> {
  if (!globalForStore.__lfdPublicCache) {
    globalForStore.__lfdPublicCache = new Map();
  }
  return globalForStore.__lfdPublicCache;
}

function invalidatePublicListCache(): void {
  getPublicListCache().clear();
}

function createSeededMemoryState(): MemoryState {
  const seed = buildDemoSeed();
  return {
    publicItems: new Map(seed.publicItems.map((item) => [item.id, item])),
    privateEvidence: new Map(seed.privateEvidence.map((ev) => [ev.item_id, ev])),
    matches: new Map(seed.matches.map((m) => [m.id, m])),
    verifications: new Map(seed.verifications.map((v) => [v.id, v])),
    notifications: [...seed.notifications],
    handoffs: new Map(),
    campusDirectory: [...seed.campusDirectory],
    failedClaims: new Map(),
    karmaPoints: new Map(),
    agentTraces: [...seed.agentTraces],
  };
}

function getMemoryState(): MemoryState {
  if (!globalForStore.__lfdMemoryState) {
    globalForStore.__lfdMemoryState = createSeededMemoryState();
  }
  return globalForStore.__lfdMemoryState;
}

/**
 * Resets the in-memory store back to its deterministic seeded state (for unit & integration tests).
 */
export function resetMemoryStore(): void {
  globalForStore.__lfdMemoryState = createSeededMemoryState();
  invalidatePublicListCache();
}

class MemoryDetectiveStore implements DetectiveStore {
  readonly mode = "demo-memory" as const;

  async listPublicItems(includeRecovered = false): Promise<PublicItem[]> {
    const cacheKey = `mem:${includeRecovered ? "all" : "active"}`;
    const cached = getPublicListCache().get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.items;
    }

    const items = Array.from(getMemoryState().publicItems.values())
      .filter((item) => includeRecovered || item.status !== "RECOVERED")
      .map(stripPrivateEvidence)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    getPublicListCache().set(cacheKey, {
      items,
      expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS,
    });
    return items;
  }

  async getPublicItem(id: string): Promise<PublicItem | null> {
    const item = getMemoryState().publicItems.get(id);
    return item ? stripPrivateEvidence(item) : null;
  }

  async getPrivateEvidence(itemId: string): Promise<PrivateItemEvidence | null> {
    return getMemoryState().privateEvidence.get(itemId) ?? null;
  }

  async saveItem(publicItem: PublicItem, privateEvidence: PrivateItemEvidence): Promise<void> {
    const state = getMemoryState();
    state.publicItems.set(publicItem.id, stripPrivateEvidence(publicItem));
    state.privateEvidence.set(publicItem.id, privateEvidence);
    invalidatePublicListCache();
  }

  async updateItemStatus(itemId: string, status: ItemStatus): Promise<void> {
    const state = getMemoryState();
    const existing = state.publicItems.get(itemId);
    if (existing) {
      state.publicItems.set(itemId, { ...existing, status });
      invalidatePublicListCache();
    }
  }

  async listMatches(): Promise<MatchCandidate[]> {
    const state = getMemoryState();
    return Array.from(state.matches.values())
      .map((m) => ({
        ...m,
        lost_item: stripPrivateEvidence(state.publicItems.get(m.lost_item_id) ?? m.lost_item),
        found_item: stripPrivateEvidence(state.publicItems.get(m.found_item_id) ?? m.found_item),
      }))
      .sort((a, b) => b.overall_score - a.overall_score);
  }

  async saveMatches(matches: MatchCandidate[]): Promise<void> {
    const state = getMemoryState();
    for (const match of matches) {
      const pairKey = `${match.lost_item_id}__${match.found_item_id}`;
      state.matches.set(pairKey, match);
    }
  }

  async getVerificationSession(id: string): Promise<VerificationSession | null> {
    return getMemoryState().verifications.get(id) ?? null;
  }

  async listVerificationSessions(foundItemId?: string): Promise<VerificationSession[]> {
    const all = Array.from(getMemoryState().verifications.values());
    if (!foundItemId) {
      return all;
    }
    return all.filter((s) => s.found_item_id === foundItemId);
  }

  async saveVerificationSession(session: VerificationSession): Promise<void> {
    getMemoryState().verifications.set(session.id, session);
  }

  async listNotifications(recipientUid?: string): Promise<NotificationRecord[]> {
    const list = getMemoryState().notifications;
    const filtered = recipientUid
      ? list.filter((n) => n.recipient_uid === recipientUid || n.recipient_uid === "all")
      : list;
    return [...filtered].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async addNotification(notification: NotificationRecord): Promise<void> {
    getMemoryState().notifications.unshift(notification);
  }

  async markNotificationRead(notificationId?: string, markAll = false): Promise<void> {
    const state = getMemoryState();
    state.notifications = state.notifications.map((n) => {
      if (markAll || (notificationId && n.id === notificationId)) {
        return { ...n, read: true };
      }
      return n;
    });
  }

  async getHandoff(id: string): Promise<HandoffRecord | null> {
    return getMemoryState().handoffs.get(id) ?? null;
  }

  async listHandoffs(): Promise<HandoffRecord[]> {
    return Array.from(getMemoryState().handoffs.values()).sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
  }

  async saveHandoff(handoff: HandoffRecord): Promise<void> {
    getMemoryState().handoffs.set(handoff.id, handoff);
  }

  async lookupDirectoryMember(
    rollOrIdNumber: string | null,
    fullName: string | null,
  ): Promise<CampusDirectoryEntry | null> {
    const dir = getMemoryState().campusDirectory;
    const normRoll = rollOrIdNumber?.trim().toLowerCase();
    const normName = fullName?.trim().toLowerCase();

    return (
      dir.find((entry) => {
        if (normRoll && entry.roll_or_id_number.toLowerCase() === normRoll) {
          return true;
        }
        if (normName && entry.full_name.toLowerCase() === normName) {
          return true;
        }
        return false;
      }) ?? null
    );
  }

  async getFailedClaimsCount(uid: string, category: ItemCategory): Promise<number> {
    return getMemoryState().failedClaims.get(`${uid}:${category}`) ?? 0;
  }

  async incrementFailedClaims(uid: string, category: ItemCategory): Promise<number> {
    const key = `${uid}:${category}`;
    const next = (getMemoryState().failedClaims.get(key) ?? 0) + 1;
    getMemoryState().failedClaims.set(key, next);
    return next;
  }

  async addKarmaPoints(uid: string, points: number): Promise<number> {
    const next = (getMemoryState().karmaPoints.get(uid) ?? 0) + points;
    getMemoryState().karmaPoints.set(uid, next);
    return next;
  }

  async getKarmaPoints(uid: string): Promise<number> {
    return getMemoryState().karmaPoints.get(uid) ?? 0;
  }

  async addAgentTrace(event: AgentTraceEvent): Promise<void> {
    getMemoryState().agentTraces.unshift(event);
  }

  async listAgentTraces(correlationId?: string): Promise<AgentTraceEvent[]> {
    const all = getMemoryState().agentTraces;
    const filtered = correlationId ? all.filter((t) => t.correlation_id === correlationId) : all;
    return [...filtered].slice(0, 100);
  }
}

let cachedFirebaseApp: App | null = null;

function getFirebaseAdminServices(): { db: Firestore; storage: Storage | null } {
  const config = getServerConfig();
  if (!config.firebaseProjectId || !config.firebaseClientEmail || !config.firebasePrivateKey) {
    throw new Error("Firebase Admin credentials are incomplete.");
  }

  if (!cachedFirebaseApp) {
    const existingApps = getApps();
    cachedFirebaseApp =
      existingApps[0] ??
      initializeApp({
        credential: cert({
          projectId: config.firebaseProjectId,
          clientEmail: config.firebaseClientEmail,
          privateKey: config.firebasePrivateKey,
        }),
        storageBucket: config.firebaseStorageBucket ?? undefined,
      });
  }

  const db = getFirestore(cachedFirebaseApp);
  const storage = config.firebaseStorageBucket ? getStorage(cachedFirebaseApp) : null;
  return { db, storage };
}

/**
 * Firestore + Firebase Storage backed repository with strict `items` / `items_private` isolation.
 */
class FirestoreDetectiveStore implements DetectiveStore {
  readonly mode = "firebase" as const;
  private readonly db: Firestore;
  private readonly storage: Storage | null;

  constructor() {
    const services = getFirebaseAdminServices();
    this.db = services.db;
    this.storage = services.storage;
  }

  private async ensureSeeded(): Promise<void> {
    if (!globalForStore.__lfdFirestoreSeedPromise) {
      globalForStore.__lfdFirestoreSeedPromise = (async () => {
        const snap = await this.db.collection("items").limit(1).get();
        if (!snap.empty) {
          return;
        }
        const seed = buildDemoSeed();
        const batch = this.db.batch();
        for (const item of seed.publicItems) {
          batch.set(this.db.collection("items").doc(item.id), stripPrivateEvidence(item));
        }
        for (const ev of seed.privateEvidence) {
          batch.set(this.db.collection("items_private").doc(ev.item_id), ev);
        }
        for (const member of seed.campusDirectory) {
          batch.set(this.db.collection("campus_directory").doc(member.uid), member);
        }
        await batch.commit();
      })();
    }
    await globalForStore.__lfdFirestoreSeedPromise;
  }

  private async maybeUploadImage(path: string, dataUrl: string | null): Promise<string | null> {
    if (!dataUrl || !this.storage || !dataUrl.startsWith("data:image/")) {
      return dataUrl;
    }
    const match = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(dataUrl);
    if (!match || !match[1] || !match[2]) {
      return dataUrl;
    }
    try {
      const bucket = this.storage.bucket();
      const file = bucket.file(path);
      const buffer = Buffer.from(match[2], "base64");
      await file.save(buffer, { contentType: match[1], resumable: false });
      return `gs://${bucket.name}/${path}`;
    } catch {
      return dataUrl;
    }
  }

  async listPublicItems(includeRecovered = false): Promise<PublicItem[]> {
    const cacheKey = `fs:${includeRecovered ? "all" : "active"}`;
    const cached = getPublicListCache().get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.items;
    }

    await this.ensureSeeded();
    const snap = await this.db.collection("items").orderBy("created_at", "desc").limit(100).get();
    const items = snap.docs
      .map((d) => stripPrivateEvidence(d.data() as PublicItem))
      .filter((item) => includeRecovered || item.status !== "RECOVERED");

    getPublicListCache().set(cacheKey, {
      items,
      expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS,
    });
    return items;
  }

  async getPublicItem(id: string): Promise<PublicItem | null> {
    const doc = await this.db.collection("items").doc(id).get();
    return doc.exists ? stripPrivateEvidence(doc.data() as PublicItem) : null;
  }

  async getPrivateEvidence(itemId: string): Promise<PrivateItemEvidence | null> {
    const doc = await this.db.collection("items_private").doc(itemId).get();
    return doc.exists ? (doc.data() as PrivateItemEvidence) : null;
  }

  async saveItem(publicItem: PublicItem, privateEvidence: PrivateItemEvidence): Promise<void> {
    const storedRaw = await this.maybeUploadImage(
      `items-private/${publicItem.id}/raw`,
      privateEvidence.raw_image_data_url,
    );
    await this.db.collection("items").doc(publicItem.id).set(stripPrivateEvidence(publicItem));
    await this.db
      .collection("items_private")
      .doc(publicItem.id)
      .set({ ...privateEvidence, raw_image_data_url: storedRaw });
    invalidatePublicListCache();
  }

  async updateItemStatus(itemId: string, status: ItemStatus): Promise<void> {
    await this.db.collection("items").doc(itemId).update({ status });
    invalidatePublicListCache();
  }

  async listMatches(): Promise<MatchCandidate[]> {
    const snap = await this.db
      .collection("matches")
      .orderBy("overall_score", "desc")
      .limit(50)
      .get();
    return snap.docs.map((d) => d.data() as MatchCandidate);
  }

  async saveMatches(matches: MatchCandidate[]): Promise<void> {
    const batch = this.db.batch();
    for (const m of matches) {
      const pairKey = `${m.lost_item_id}__${m.found_item_id}`;
      batch.set(this.db.collection("matches").doc(pairKey), m);
    }
    await batch.commit();
  }

  async getVerificationSession(id: string): Promise<VerificationSession | null> {
    const doc = await this.db.collection("verifications").doc(id).get();
    return doc.exists ? (doc.data() as VerificationSession) : null;
  }

  async listVerificationSessions(foundItemId?: string): Promise<VerificationSession[]> {
    const ref = foundItemId
      ? this.db.collection("verifications").where("found_item_id", "==", foundItemId)
      : this.db.collection("verifications");
    const snap = await ref.limit(50).get();
    return snap.docs.map((d) => d.data() as VerificationSession);
  }

  async saveVerificationSession(session: VerificationSession): Promise<void> {
    await this.db.collection("verifications").doc(session.id).set(session);
  }

  async listNotifications(recipientUid?: string): Promise<NotificationRecord[]> {
    const snap = await this.db
      .collection("notifications")
      .orderBy("created_at", "desc")
      .limit(50)
      .get();
    const all = snap.docs.map((d) => d.data() as NotificationRecord);
    if (!recipientUid) {
      return all;
    }
    return all.filter((n) => n.recipient_uid === recipientUid || n.recipient_uid === "all");
  }

  async addNotification(notification: NotificationRecord): Promise<void> {
    await this.db.collection("notifications").doc(notification.id).set(notification);
  }

  async markNotificationRead(notificationId?: string, markAll = false): Promise<void> {
    if (markAll) {
      const snap = await this.db.collection("notifications").where("read", "==", false).get();
      const batch = this.db.batch();
      snap.docs.forEach((doc) => batch.update(doc.ref, { read: true }));
      await batch.commit();
      return;
    }
    if (notificationId) {
      await this.db.collection("notifications").doc(notificationId).update({ read: true });
    }
  }

  async getHandoff(id: string): Promise<HandoffRecord | null> {
    const doc = await this.db.collection("handoffs").doc(id).get();
    return doc.exists ? (doc.data() as HandoffRecord) : null;
  }

  async listHandoffs(): Promise<HandoffRecord[]> {
    const snap = await this.db.collection("handoffs").orderBy("created_at", "desc").limit(50).get();
    return snap.docs.map((d) => d.data() as HandoffRecord);
  }

  async saveHandoff(handoff: HandoffRecord): Promise<void> {
    await this.db.collection("handoffs").doc(handoff.id).set(handoff);
  }

  async lookupDirectoryMember(
    rollOrIdNumber: string | null,
    fullName: string | null,
  ): Promise<CampusDirectoryEntry | null> {
    if (rollOrIdNumber) {
      const snap = await this.db
        .collection("campus_directory")
        .where("roll_or_id_number", "==", rollOrIdNumber.trim())
        .limit(1)
        .get();
      if (!snap.empty && snap.docs[0]) {
        return snap.docs[0].data() as CampusDirectoryEntry;
      }
    }
    if (fullName) {
      const snap = await this.db
        .collection("campus_directory")
        .where("full_name", "==", fullName.trim())
        .limit(1)
        .get();
      if (!snap.empty && snap.docs[0]) {
        return snap.docs[0].data() as CampusDirectoryEntry;
      }
    }
    return null;
  }

  async getFailedClaimsCount(uid: string, category: ItemCategory): Promise<number> {
    const doc = await this.db.collection("user_stats").doc(uid).get();
    const data = doc.data() as { failed_claims?: Record<string, number> } | undefined;
    return data?.failed_claims?.[category] ?? 0;
  }

  async incrementFailedClaims(uid: string, category: ItemCategory): Promise<number> {
    const current = await this.getFailedClaimsCount(uid, category);
    const next = current + 1;
    await this.db
      .collection("user_stats")
      .doc(uid)
      .set({ failed_claims: { [category]: next } }, { merge: true });
    return next;
  }

  async addKarmaPoints(uid: string, points: number): Promise<number> {
    const current = await this.getKarmaPoints(uid);
    const next = current + points;
    await this.db.collection("user_stats").doc(uid).set({ karma_points: next }, { merge: true });
    return next;
  }

  async getKarmaPoints(uid: string): Promise<number> {
    const doc = await this.db.collection("user_stats").doc(uid).get();
    const data = doc.data() as { karma_points?: number } | undefined;
    return data?.karma_points ?? 0;
  }

  async addAgentTrace(event: AgentTraceEvent): Promise<void> {
    await this.db.collection("agent_traces").doc(event.id).set(event);
  }

  async listAgentTraces(correlationId?: string): Promise<AgentTraceEvent[]> {
    const ref = correlationId
      ? this.db.collection("agent_traces").where("correlation_id", "==", correlationId)
      : this.db.collection("agent_traces").orderBy("timestamp", "desc");
    const snap = await ref.limit(100).get();
    return snap.docs.map((d) => d.data() as AgentTraceEvent);
  }
}

let cachedFirestoreStore: FirestoreDetectiveStore | null = null;
const memoryStoreSingleton = new MemoryDetectiveStore();

/**
 * Returns the active data store: Firebase Firestore/Storage when configured and `DEMO_MODE !== true`,
 * or the graceful seeded in-memory store otherwise.
 */
export function getStore(): DetectiveStore {
  const config = getServerConfig();
  if (config.demoMode) {
    return memoryStoreSingleton;
  }
  try {
    if (!cachedFirestoreStore) {
      cachedFirestoreStore = new FirestoreDetectiveStore();
    }
    return cachedFirestoreStore;
  } catch {
    return memoryStoreSingleton;
  }
}
