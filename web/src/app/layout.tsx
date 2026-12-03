import type { Metadata } from "next";
import { IBM_Plex_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const plexSans = IBM_Plex_Sans({
  variable: "--font-ibm-plex-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "PowerTelemetry Dashboard",
  description: "Node monitoring and control panel",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html:
          "try { document.documentElement.classList.toggle('dark', localStorage.getItem('telemetry.theme') === 'dark') } catch {}",
        }} />
      </head>
      <body className={`${plexSans.variable} ${jetbrainsMono.variable} antialiased`}>{children}</body>
    </html>
  );
}
