"use client";

import { getApp, getApps, initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";

export interface ActiveUserProfile {
  uid: string;
  displayName: string;
  email: string | null;
  mode: "firebase" | "demo";
}

export const DEMO_USER_PROFILE: ActiveUserProfile = {
  uid: "demo-student-01",
  displayName: "Demo Campus User",
  email: "demo.student@campus.edu",
  mode: "demo",
};

/**
 * Returns true if public Firebase Web SDK configuration variables are populated.
 */
export function isFirebaseWebConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN &&
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  );
}

function getFirebaseAuthInstance() {
  if (!isFirebaseWebConfigured()) {
    return null;
  }
  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
          authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
          projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
          storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
          appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
        });
  return getAuth(app);
}

/**
 * Subscribes to Firebase Auth state if configured, otherwise emits the deterministic Demo User.
 */
export function subscribeToUserSession(
  onUserChange: (profile: ActiveUserProfile) => void,
): () => void {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    onUserChange(DEMO_USER_PROFILE);
    return () => {};
  }

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      onUserChange({
        uid: user.uid,
        displayName: user.displayName || user.email || "Campus Member",
        email: user.email,
        mode: "firebase",
      });
    } else {
      onUserChange(DEMO_USER_PROFILE);
    }
  });
}

/**
 * Triggers Google Sign-In via Firebase Auth when configured; returns Demo User otherwise.
 */
export async function signInWithCampusGoogle(): Promise<ActiveUserProfile> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    return DEMO_USER_PROFILE;
  }
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(auth, provider);
  return {
    uid: cred.user.uid,
    displayName: cred.user.displayName || cred.user.email || "Campus Member",
    email: cred.user.email,
    mode: "firebase",
  };
}

/**
 * Signs out of Firebase Auth if active.
 */
export async function signOutCampusSession(): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (auth) {
    await signOut(auth);
  }
}
