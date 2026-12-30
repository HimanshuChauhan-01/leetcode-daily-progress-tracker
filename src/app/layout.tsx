import type { Metadata } from "next";
import React from "react";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LeetCode & Codeforces Cohort Tracker",
  description:
    "Live daily LeetCode + Codeforces progress tracker and real-time cohort contest leaderboard.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
