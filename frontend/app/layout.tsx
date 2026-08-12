import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Quantum Room", template: "%s · Quantum Room" },
  description: "Conversation, made durable. Evidence-linked meetings for accountable teams.",
};

export const viewport: Viewport = {
  themeColor: "#10251e",
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
