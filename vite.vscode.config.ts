import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const shims = {
  "@tauri-apps/api/core": "tauriCore",
  "@tauri-apps/plugin-opener": "tauriOpener",
  "@tauri-apps/plugin-process": "tauriProcess",
  "@tauri-apps/plugin-updater": "tauriUpdater",
};

/**
 * The app for the VS Code extension's webviews, the sidebar and the table tabs, which reach the
 * backend through the extension.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  resolve: {
    alias: Object.entries(shims).map(([module, shim]) => ({
      find: new RegExp(`^${module}$`),
      replacement: `/vscode/webview/${shim}.ts`,
    })),
  },
  build: {
    outDir: "vscode/media",
    emptyOutDir: true,
    rolldownOptions: { input: "vscode/webview/index.html" },
  },
});
