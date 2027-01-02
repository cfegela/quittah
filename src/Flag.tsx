import type { CustomCategory } from "../shared/custom";
import type { PersonalFlag } from "../shared/personal";

const LABELS: Record<CustomCategory, string> = {
  negative: "Cut back",
  moderation: "In moderation",
  positive: "Do more",
};

/** Personal flags use the same colors: green like Do more, red like Cut back. */
const PERSONAL: Record<PersonalFlag, { category: CustomCategory; label: string }> = {
  green: { category: "positive", label: "Green" },
  red: { category: "negative", label: "Red" },
};

/**
 * The icon for a custom or personal activity: a line-art flag in the built-in icons' style, red, yellow or green
 * for a custom activity's type, or green or red for a personal one.
 */
export function Flag(props: { category: CustomCategory } | { personal: PersonalFlag }) {
  const { category, label } =
    "personal" in props ? PERSONAL[props.personal] : { category: props.category, label: LABELS[props.category] };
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
      aria-label={`${label} flag`}
    >
      <path d="M5 21V3.5" />
      <path d="M5 4h12.5l-2.5 4.5 2.5 4.5H5" />
    </svg>
  );
}
