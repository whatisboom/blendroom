import type { Metadata } from "next";
import Link from "next/link";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Spotify Collab - Collaborative Music Sessions",
  description: "Create collaborative Spotify sessions where everyone's music taste influences the playlist",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={inter.className}>
        <Providers>
          {children}
          <footer className="py-6 text-center text-sm text-gray-500">
            <Link href="/privacy" className="underline hover:text-gray-300">
              Privacy
            </Link>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
