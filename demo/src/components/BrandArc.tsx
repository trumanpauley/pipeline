/** The three-node Pipeline arc, drawn in on mount (CSS in styles.css). */
export function BrandArc({ className = '' }: { className?: string }) {
  return (
    <svg className={`brand-arc ${className}`} viewBox="35.5 46.9 111.3 44.6" aria-hidden="true" focusable="false">
      <path className="ba-arc" d="M51.5 77.6 Q91.2 44.3 130.8 77.6" pathLength={1} />
      <circle className="ba-ring" cx="130.8" cy="77.6" r="6.5" />
      <circle className="ba-node n1" cx="51.5" cy="77.6" r="4.9" />
      <circle className="ba-node n2" cx="91.2" cy="60.9" r="5.5" />
      <circle className="ba-node n3" cx="130.8" cy="77.6" r="6.5" />
    </svg>
  );
}
