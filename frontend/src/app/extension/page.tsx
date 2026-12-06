import type { Metadata } from "next";
import { ExtensionView } from "./view";

export const metadata: Metadata = {
  title: "Axion for your browser",
  description: "The Axion wallet as a browser extension: AI agents, swaps and post-quantum keys from your toolbar.",
};

export default function ExtensionPage() {
  return <ExtensionView />;
}
