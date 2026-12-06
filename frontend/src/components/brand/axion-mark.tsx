import Image from "next/image";
import mark from "./axion-mark.png";

export function AxionMark({ size = 22 }: { size?: number }) {
  return <Image src={mark} alt="" aria-hidden width={size} height={size} loading="eager" className="shrink-0 select-none" draggable={false} />;
}

export function AxionLogo({ size = 22 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <AxionMark size={size} />
      <span className="text-[14px] font-medium tracking-[-0.01em] text-white">Axion</span>
    </span>
  );
}
