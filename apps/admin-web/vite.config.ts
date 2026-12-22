import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import { cloudflareStaticAssetsHeadersPlugin } from "@gitiempo/web-config/csp-headers";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [
      vue(),
      tailwindcss(),
      cloudflareStaticAssetsHeadersPlugin({
        buildEnv: env,
        appOrigins: "gitiempo-admin.itsua.dev / admin.gitiempo.com",
      }),
    ],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: {
      port: Number(env.DEV_SERVER_PORT || 5174),
      strictPort: env.DEV_SERVER_STRICT_PORT === "true",
    },
  };
});
