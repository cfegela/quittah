import type { CustomCategory } from "../shared/custom";

const LABELS: Record<CustomCategory, string> = {
  negative: "Cut back",
  moderation: "In moderation",
  positive: "Do more",
};

/** The icon for a custom activity: a red, yellow, or green flag for its type. */
export function Flag({ category }: { category: CustomCategory }) {
  return (
    <svg className={`flag ${category}`} viewBox="0 0 24 24" role="img" aria-label={`${LABELS[category]} flag`}>
      <rect x="4" y="2.5" width="2" height="19" rx="1" fill="#c9c3df" />
      <path d="M6.5 3.5h11.2c.9 0 1.3 1 .8 1.7L16 9l2.5 3.8c.5.7.1 1.7-.8 1.7H6.5z" fill="currentColor" />
    </svg>
  );
}
