import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ConsoleShell } from "@/components/console-shell";
import { EnvValidationError, getPublicEnv } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  title: "SaaS Engine — Platform Console",
  description:
    "Open-source, modular SaaS platform engineering foundation and administration console.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  let appName = "SaaS Engine";
  let nodeEnv = "unknown";

  try {
    const env = getPublicEnv();
    appName = env.appName;
    nodeEnv = env.nodeEnv;
  } catch (error) {
    if (error instanceof EnvValidationError) {
      nodeEnv = "invalid";
    }
  }

  return (
    <html lang="en">
      <body className="antialiased">
        <ConsoleShell appName={appName} nodeEnv={nodeEnv}>
          {children}
        </ConsoleShell>
      </body>
    </html>
  );
}
