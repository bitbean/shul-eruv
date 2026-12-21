import type { Firestore } from "@google-cloud/firestore";
import { z } from "zod";
import { parseConfig } from "../src/configImport.js";
import { shulsSchema, shulName, shulNamesPath, shulPosition } from "./shuls.js";

export class MapError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const version = z.number().int().positive();
const email = z.string().trim().toLowerCase().max(254).email();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("access") }),
  z.object({ action: z.literal("shuls") }),
  z.object({ action: z.literal("addShul"), position: shulPosition, name: shulName }),
  z.object({ action: z.literal("renameShul"), position: shulPosition, previous: z.string(), name: shulName }),
  z.object({ action: z.literal("users") }),
  z.object({ action: z.literal("setRole"), email, role: z.enum(["editor", "admin"]).nullable() }),
  z.object({ action: z.literal("history"), before: version.optional() }),
  z.object({ action: z.literal("version"), version }),
  z.object({ action: z.literal("publish"), base: version, json: z.string() }),
]);

export function googleEmail(token: {email?: string; email_verified?: boolean; firebase: {sign_in_provider: string}}) {
  const result = email.safeParse(token.email);
  if (!result.success || !token.email_verified || token.firebase.sign_in_provider !== "google.com") {
    throw new MapError(403, "Sign in with a verified Google account.");
  }
  return result.data;
}

export function publicMap(data?: FirebaseFirestore.DocumentData) {
  if (!data || !version.safeParse(data.version).success) throw new MapError(503, "Map unavailable.");
  return { version: data.version as number, config: parseConfig(data.json) };
}

export async function execute(db: Firestore, actor: string, input: unknown) {
  const result = command.safeParse(input);
  if (!result.success) throw new MapError(400, "Check the email address or request details.");
  const cmd = result.data;
  const users = db.collection("users");
  const versions = db.collection("versions");
  const current = db.doc("maps/current");
  return db.runTransaction(async tx => {
    const role = (await tx.get(users.doc(actor))).get("role");
    if (role !== "admin" && role !== "editor") {
      throw new MapError(403, "This account has no editing access. Ask a map admin to add your email.");
    }
    switch (cmd.action) {
      case "access":
        return { email: actor, role };
      case "shuls":
      case "addShul":
      case "renameShul": {
        if (role !== "admin") throw new MapError(403, "Admin access required.");
        const ref = db.doc(shulNamesPath);
        const stored = shulsSchema.safeParse((await tx.get(ref)).get("items"));
        if (!stored.success) throw new MapError(503, "Shul access is unavailable.");
        const items = stored.data;
        if (cmd.action === "addShul") {
          const key = cmd.position.join(",");
          if (items.some(item => item.position.join(",") === key)) {
            throw new MapError(409, "There is already a shul at that pin. Choose another location.");
          }
          const item = { position: cmd.position, name: cmd.name };
          tx.set(ref, { items: [...items, item] });
          return { item };
        }
        if (cmd.action === "renameShul") {
          const key = cmd.position.join(",");
          const item = items.find(shul => shul.position.join(",") === key);
          if (!item || item.name !== cmd.previous) {
            throw new MapError(409, "This shul changed. Hide and show shuls again to refresh.");
          }
          item.name = cmd.name;
          tx.set(ref, { items });
          return { name: cmd.name };
        }
        return { items };
      }
      case "users": {
        if (role !== "admin") throw new MapError(403, "Admin access required.");
        const list = await tx.get(users);
        return { users: list.docs.map(d => ({ email: d.id, role: d.get("role"), owner: !!d.get("owner") })) };
      }
      case "setRole": {
        if (role !== "admin") throw new MapError(403, "Admin access required.");
        const target = users.doc(cmd.email);
        if (cmd.email === actor || (await tx.get(target)).get("owner")) {
          throw new MapError(403, "You cannot change your own access or the owner's.");
        }
        if (cmd.role) tx.set(target, { role: cmd.role });
        else tx.delete(target);
        return { updated: true };
      }
      case "history": {
        let query = versions.orderBy("version", "desc").select("version", "author", "publishedAt");
        if (cmd.before) query = query.startAfter(cmd.before);
        const list = await tx.get(query.limit(20));
        return { versions: list.docs.map(d => d.data()) };
      }
      case "version":
        return publicMap((await tx.get(versions.doc(String(cmd.version)))).data());
      case "publish": {
        const snapshot = await tx.get(current);
        if (snapshot.get("version") !== cmd.base) {
          throw new MapError(409, "Someone published a newer map. Export your draft, reload and review the latest changes before publishing.");
        }
        let json: string;
        try {
          json = JSON.stringify(parseConfig(cmd.json));
        } catch {
          throw new MapError(400, "Invalid map. Check your edits or import a valid map.");
        }
        // Store JSON as text because Firestore does not support nested coordinate arrays.
        if (Buffer.byteLength(json) > 950_000) throw new MapError(413, "Map exceeds the 950 KB publishing limit.");
        const next = { version: cmd.base + 1, json };
        tx.create(versions.doc(String(next.version)), { ...next, author: actor, publishedAt: new Date().toISOString() });
        tx.set(current, next);
        return { version: next.version };
      }
    }
  });
}
