import { Firestore } from "@google-cloud/firestore";
import { getVercelOidcToken } from "@vercel/oidc";
import { IdentityPoolClient } from "google-auth-library";

export const projectId = "brookwood-eruv-map";
export const db = new Firestore({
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
