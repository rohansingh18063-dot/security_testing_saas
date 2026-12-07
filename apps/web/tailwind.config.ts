import type { Config } from "tailwindcss";

// Pastel module palette: shades 50/100/200/700/900 per module token.
const shades = (a: string, b: string, c: string, d: string, e: string) => ({
  50: a,
  100: b,
  200: c,
  700: d,
  900: e,
});

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        "overview-blue": shades("#EFF6FF", "#DBEAFE", "#BFDBFE", "#1D4ED8", "#1E3A8A"),
        "projects-teal": shades("#F0FDFA", "#CCFBF1", "#99F6E4", "#0F766E", "#134E4A"),
        "audits-violet": shades("#F5F3FF", "#EDE9FE", "#DDD6FE", "#6D28D9", "#4C1D95"),
        "reports-sky": shades("#F0F9FF", "#E0F2FE", "#BAE6FD", "#0369A1", "#0C4A6E"),
        "integrations-lime": shades("#F7FEE7", "#ECFCCB", "#D9F99D", "#4D7C0F", "#365314"),
        "security-rose": shades("#FFF1F2", "#FFE4E6", "#FECDD3", "#BE123C", "#881337"),
        "performance-amber": shades("#FFFBEB", "#FEF3C7", "#FDE68A", "#B45309", "#78350F"),
        "architecture-indigo": shades("#EEF2FF", "#E0E7FF", "#C7D2FE", "#4338CA", "#312E81"),
        "findings-orange": shades("#FFF7ED", "#FFEDD5", "#FED7AA", "#C2410C", "#7C2D12"),
        "fixes-emerald": shades("#ECFDF5", "#D1FAE5", "#A7F3D0", "#047857", "#064E3B"),
        "settings-cyan": shades("#ECFEFF", "#CFFAFE", "#A5F3FC", "#0E7490", "#164E63"),
        sidebar: "#EEF1FF",
      },
      fontFamily: {
        // Font files are expected to be self-hosted (CSP font-src 'self');
        // see globals.css TODO. System fallbacks keep the layout usable.
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        heading: ["Space Grotesk", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
