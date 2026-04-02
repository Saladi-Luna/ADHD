import { initializeApp, getApps, getApp } from "firebase/app";
import {
  collection,
  DocumentData,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  orderBy,
  QueryDocumentSnapshot,
  QuerySnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { Task, RewardState, WeeklyPlanner } from "./types";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const db = getFirestore(app);

export { db, serverTimestamp };

export const DEFAULT_SYNC_NAMESPACE = "pravallika-main";

export function getSyncNamespace(): string {
  if (typeof window === "undefined") return DEFAULT_SYNC_NAMESPACE;
  return window.localStorage.getItem("syncNamespace") || DEFAULT_SYNC_NAMESPACE;
}

function userRoot(namespace?: string) {
  return `users/${namespace || DEFAULT_SYNC_NAMESPACE}`;
}

export function listenToTasks(callback: (tasks: Task[]) => void): () => void {
  const namespace = getSyncNamespace();
  const q = query(collection(db, `${userRoot(namespace)}/tasks`), orderBy("createdAt", "asc"));

  return onSnapshot(q, (snapshot: QuerySnapshot<DocumentData>) => {
    const tasks = snapshot.docs.map((d: QueryDocumentSnapshot<DocumentData>) => ({
      id: d.id,
      ...d.data(),
    })) as Task[];
    callback(tasks);
  });
}

export async function upsertTask(task: Omit<Task, "id"> & { id?: string }) {
  const namespace = getSyncNamespace();
  const ref = task.id
    ? doc(db, `${userRoot(namespace)}/tasks/${task.id}`)
    : doc(collection(db, `${userRoot(namespace)}/tasks`));

  await setDoc(
    ref,
    {
      ...task,
      userId: getSyncNamespace(),
      id: ref.id,
      updatedAt: Date.now(),
      createdAt: task.createdAt ?? Date.now(),
      serverUpdatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function patchTask(taskId: string, patch: Partial<Task>) {
  const namespace = getSyncNamespace();
  const ref = doc(db, `${userRoot(namespace)}/tasks/${taskId}`);
  await updateDoc(ref, {
    ...patch,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
}

export async function getRewards(): Promise<RewardState> {
  const namespace = getSyncNamespace();
  const ref = doc(db, `${userRoot(namespace)}/meta/rewards`);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const initial: RewardState = {
      points: 0,
      streakDays: 0,
      level: 1,
      updatedAt: Date.now(),
    };
    await setDoc(ref, initial);
    return initial;
  }

  return snap.data() as RewardState;
}

export async function updateRewards(patch: Partial<RewardState>) {
  const namespace = getSyncNamespace();
  const ref = doc(db, `${userRoot(namespace)}/meta/rewards`);
  await setDoc(
    ref,
    {
      ...patch,
      updatedAt: Date.now(),
      serverUpdatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function getWeeklyPlanner(): Promise<WeeklyPlanner | null> {
  const namespace = getSyncNamespace();
  const ref = doc(db, `${userRoot(namespace)}/meta/weeklyPlanner`);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return null;
  }

  return snap.data() as WeeklyPlanner;
}

export async function updateWeeklyPlanner(planner: WeeklyPlanner) {
  const namespace = getSyncNamespace();
  const ref = doc(db, `${userRoot(namespace)}/meta/weeklyPlanner`);
  await setDoc(
    ref,
    {
      ...planner,
      updatedAt: Date.now(),
      serverUpdatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}
