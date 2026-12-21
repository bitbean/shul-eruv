import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const SOURCE_REPOSITORY = "https://github.com/bitbean/shul-eruv";

const {
  VERCEL_GIT_PROVIDER: gitProvider,
  VERCEL_GIT_REPO_OWNER: repoOwner,
  VERCEL_GIT_REPO_SLUG: repoSlug,
  VERCEL_GIT_COMMIT_SHA: commitSha,
} = process.env;

const sourceCodeUrl = gitProvider === "github" && repoOwner && repoSlug && commitSha
  ? `https://github.com/${repoOwner}/${repoSlug}/tree/${commitSha}`
  : SOURCE_REPOSITORY;

export default defineConfig({
  define: { __SOURCE_CODE_URL__: JSON.stringify(sourceCodeUrl) },
  plugins: [react()],
});
