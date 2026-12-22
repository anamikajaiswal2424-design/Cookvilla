import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { paymentApiPlugin } from "./scripts/payment-dev-server";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [paymentApiPlugin(), react(), tailwindcss()],
  server: {
    proxy: {
      "/api": {
        target: "https://flipcart-backend-jfmj.onrender.com",
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
