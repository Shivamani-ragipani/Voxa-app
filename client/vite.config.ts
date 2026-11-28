import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@voxa/shared": path.resolve(__dirname, "../shared/src/index.ts") } },
  build: {
    // Split long-lived vendor code from app code: smaller first parse on
    // phones, and vendor chunks stay cached across app updates.
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          motion: ["framer-motion"],
          supabase: ["@supabase/supabase-js"],
          forms: ["react-hook-form", "@hookform/resolvers", "zod", "@tanstack/react-query"],
        },
      },
    },
  },
});
