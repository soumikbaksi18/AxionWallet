import { Receive } from "@/components/popup/receive";

// Wallet state lives in this browser (localStorage), so there is nothing to prerender.
export const instant = false;

export default function Page() {
  return <Receive />;
}
