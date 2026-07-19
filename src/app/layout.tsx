import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "User Journey — Jitsu tracker_v2",
  description: "Stitch a user journey by anonymousId from jitsu_db.tracker_v2",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
