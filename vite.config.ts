import { defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { handleHiddenItems } from "./api/hidden-items";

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

function hiddenItemsPlugin(): Plugin {
  function configure(server: ViteDevServer | PreviewServer) {
    const env = loadEnv(server.config.mode, server.config.envDir, "SHUL_MAP_");
    server.middlewares.use("/api/hidden-items", (request, response) => {
      void handleHiddenItems(request, response, env);
    });
  }

  return {
    name: "hidden-items",
    configureServer: configure,
    configurePreviewServer: configure,
  };
}

export default defineConfig({
  define: { __SOURCE_CODE_URL__: JSON.stringify(sourceCodeUrl) },
  plugins: [react(), hiddenItemsPlugin()],
});
