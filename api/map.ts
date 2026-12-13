import type { IncomingMessage, ServerResponse } from "node:http";
import { Firestore } from "@google-cloud/firestore";
import { getVercelOidcToken } from "@vercel/oidc";
import { IdentityPoolClient } from "google-auth-library";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { execute, googleEmail, MapError, publicMap } from "../server/map.js";

const projectId = "brookwood-eruv-map";
const keys = createRemoteJWKSet(new URL(
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
));
const claims = z.object({
  sub: z.string().min(1).max(128),
  iat: z.number().int().positive(),
  auth_time: z.number().int().positive(),
  email: z.string(),
  email_verified: z.boolean(),
  firebase: z.object({ sign_in_provider: z.string() }),
});

async function verify(token: string) {
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ["RS256"], audience: projectId, issuer: "https://securetoken.google.com/" + projectId,
    requiredClaims: ["exp", "iat", "sub", "auth_time"],
  });
  const identity = claims.parse(payload);
  const now = Date.now() / 1000;
  if (identity.iat > now || identity.auth_time > now) throw new Error("Future token");
  return identity;
}
const db = new Firestore({
  projectId, preferRest: true,
  authClient: new IdentityPoolClient({
    type: "external_account",
    audience: "//iam.googleapis.com/projects/147388000537/locations/global/workloadIdentityPools/vercel/providers/shul-eruv",
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    subject_token_supplier: { getSubjectToken: () => getVercelOidcToken() },
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  }),
});

async function readBody(req: IncomingMessage & { body?: unknown }) {
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new MapError(415, "JSON required.");
  if (req.body !== undefined) return req.body;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > 2_100_000) throw new MapError(413, "Request too large.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new MapError(400, "Invalid JSON."); }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  function send(status: number, body: unknown) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "private, no-store" });
    res.end(JSON.stringify(body));
  }
  try {
    if (req.method === "GET") return send(200, publicMap((await db.doc("maps/current").get()).data()));
    if (req.method !== "POST") throw new MapError(405, "Use GET or POST.");
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) throw new MapError(401, "Sign in to edit.");
    const identity = await verify(token).catch(() => {
      throw new MapError(401, "Sign in again to continue.");
    });
    send(200, await execute(db, googleEmail(identity), await readBody(req)));
  } catch (e) {
    if (e instanceof MapError) return send(e.status, { error: e.message });
    console.error("Map request failed", (e as {code?: string}).code);
    send(503, { error: "Map service unavailable. Please retry." });
  }
}
