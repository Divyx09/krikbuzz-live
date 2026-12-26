import { AuthProvider } from "@/components/AuthContext";
import "./globals.css";

export const metadata = {
  title: "Krikbuzz Live — Real-Time Cricket Match Centre",
  description:
    "Live ball-by-ball cricket match centre with WebSocket replay, over predictions, moderated fan chat, and grounded Gemini AI.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#f4f6f9] text-[#1e293b] antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
