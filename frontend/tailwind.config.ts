import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#EDEDE8",
        card: "#FFFFFF",
        ink: "#111111",
        lime: "#C6F432",
        "chip-muted": "#E4E4DE",
        "thumb-bg": "#F4F4EF",
        "text-body": "#333333",
        "text-muted": "#555555",
        border: "#DDDDD6",
        "dark-row": "#262626",
      },
      borderRadius: {
        card: "24px",
        source: "20px",
        btn: "12px",
        row: "10px",
      },
      fontFamily: {
        heading: ['"Space Grotesk"', "system-ui", "sans-serif"],
        body: ["Inter", "system-ui", "sans-serif"],
      },
      letterSpacing: {
        heading: "-0.02em",
      },
      screens: {
        bento: "900px",
      },
      maxWidth: {
        page: "1200px",
      },
    },
  },
  plugins: [],
} satisfies Config;
