import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, type User } from "firebase/auth";
import firebaseConfig from "./firebase-web.json";
import { parseConfig } from "./configImport";
import { eruvConfig, type EruvConfig } from "./mapData";

export type Access = { email: string; role: "editor" | "admin" };
export type Publication = { version: number; dates?: { english: string; hebrew: string } };
export type PublishedMap = Publication & { config: EruvConfig };
export const local = import.meta.env.DEV;
export const auth = getAuth(initializeApp(firebaseConfig));

export function login() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return signInWithPopup(auth, provider);
}
export const logout = () => signOut(auth);

export async function request<T>(command: object, user: User | null = auth.currentUser): Promise<T> {
  if (!user) throw new Error("Please sign in again.");
  const response = await fetch("/api/map", {
    method: "POST",
    headers: { Authorization: "Bearer " + await user.getIdToken(), "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(25000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Request failed. Try again.");
  return result;
}

export async function loadMap(): Promise<PublishedMap> {
  if (local) return { version: 0, config: eruvConfig };
  const response = await fetch("/api/map", { cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Could not load the published map.");
  const { version, dates, config } = await response.json();
  return { version, dates, config: parseConfig(JSON.stringify(config)) };
}
