/** Glass cube splitting a beam into a spectrum (ref: prism). */
export function Prism({ size = 180, className = "" }: { size?: number; className?: string }) {
  return (
    <div className={`prism-stage ${className}`} style={{ width: size * 2.6, height: size * 2.2 }} aria-hidden>
      <div className="prism-beam in" />
      <div className="prism-beam out a" />
      <div className="prism-beam out b" />
      <div className="cube" style={{ ["--s" as string]: `${size}px` }}>
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
