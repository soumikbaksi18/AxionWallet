import type { Metadata } from "next";
import { Deck } from "./deck";

export const metadata: Metadata = {
  title: "Axion: the pitch",
  description: "The problem with agent wallets, the evidence, what Axion does about it, and the demo.",
};

export default function SlidePage() {
  return <Deck />;
}
