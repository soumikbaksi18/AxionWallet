import type { Metadata } from "next";
import { PopupEntry } from "./entry";

export const metadata: Metadata = {
  title: "Axion Wallet",
  robots: { index: false },
};

/** What the browser extension frames: marks the frame as the popup, then opens the wallet. */
export default function PopupPage() {
  return <PopupEntry />;
}
