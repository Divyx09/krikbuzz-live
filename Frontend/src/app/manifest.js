export default function manifest() {
  return {
    name: "Krikbuzz Live — Real-Time Cricket Match Centre",
    short_name: "Krikbuzz Live",
    description:
      "Live ball-by-ball cricket scoreboard with zero-gap WebSocket replay, over predictions, moderated fan chat, and grounded Gemini AI.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f6f9",
    theme_color: "#2563eb",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
