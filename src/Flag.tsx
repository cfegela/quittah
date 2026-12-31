import type { CustomCategory } from "../shared/custom";

const LABELS: Record<CustomCategory, string> = {
  negative: "Cut back",
  moderation: "In moderation",
  positive: "Do more",
};

/** The icon for a custom activity: a line-art flag, red, yellow or green for its type, in the built-in icons' style. */
export function Flag({ category }: { category: CustomCategory }) {
  return (
    <svg
      className={`flag activity-icon ${category}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label={`${LABELS[category]} flag`}
    >
      <path d="M5 21V3.5" />
      <path d="M5 4h12.5l-2.5 4.5 2.5 4.5H5" />
    </svg>
  );
}
