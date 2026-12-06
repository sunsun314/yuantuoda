import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: "#2563eb",
          soft: "#eff6ff",
          dark: "#1d4ed8",
        },
        ink: {
          DEFAULT: "#0f172a",
          muted: "#64748b",
          faint: "#94a3b8",
        },
        surface: "#f8fafc",
        line: "#e5e7eb",
        status: {
          idle: "#94a3b8",
          info: "#2563eb",
          warn: "#f59e0b",
          ok: "#16a34a",
          danger: "#dc2626",
        },
      },
      borderRadius: {
        card: "8px",
      },
      fontSize: {
        base: ["14px", "22px"],
        table: ["13px", "20px"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(15, 23, 42, 0.06)",
      },
    },
  },
  plugins: [],
};

export default config;
