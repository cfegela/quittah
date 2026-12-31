import type { ReactNode } from "react";
import type { ActivityType } from "../shared/rules";

// Line-art icons for the built-in activities: 24×24, drawn with currentColor so each takes its group's color.
const PATHS: Record<ActivityType, ReactNode> = {
  drink: (
    <>
      <path d="M6 3h12l-1.5 17a1 1 0 0 1-1 .9h-7a1 1 0 0 1-1-.9z" />
      <path d="M6.5 8h11" />
    </>
  ),
  restaurant: (
    <>
      <path d="M5 3v5a2 2 0 0 0 4 0V3" />
      <path d="M7 3v18" />
      <path d="M18 21V3c-2.2 0-3.5 2.5-3.5 7H18" />
    </>
  ),
  social: (
    <>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M11 18h2" />
    </>
  ),
  wine: (
    <>
      <path d="M7 3h10l-1 6a4 4 0 0 1-8 0z" />
      <path d="M12 13v7" />
      <path d="M8.5 20.5h7" />
    </>
  ),
  thc: (
    <>
      <path d="M5 19C5 10.5 10 5 19 5c0 9-5.5 14-14 14z" />
      <path d="M5 19l8.5-8.5" />
    </>
  ),
  salad: (
    <>
      <path d="M3 11h18a9 9 0 0 1-18 0z" />
      <path d="M8.5 11c0-3 1.6-5.2 4.5-6" />
      <path d="M13.5 11c.4-2.2 1.9-3.8 4.5-4.5" />
    </>
  ),
  exercise: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  hobbies: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.7-1 1.1-1.9-.7-1.1-.1-2.6 1.3-2.6H17a4 4 0 0 0 4-4C21 7.1 17 3 12 3z" />
      <circle cx="7.5" cy="11" r="1" />
      <circle cx="10" cy="7" r="1" />
      <circle cx="15" cy="7.5" r="1" />
    </>
  ),
  reading: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
      <path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" />
    </>
  ),
  sex: <path d="M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z" />,
  sleep: <path d="M20.5 14A8.5 8.5 0 1 1 10 3.5a6.5 6.5 0 0 0 10.5 10.5z" />,
  // Healthcare & Wellbeing (stored as "meds"): a medical cross, broader than a pill.
  meds: <path d="M9 3.5h6v5.5h5.5v6H15v5.5H9V15H3.5V9H9z" />,
  // Chores & Adulting: a checklist.
  chores: (
    <>
      <rect x="5" y="3.5" width="14" height="17" rx="2" />
      <path d="M8.5 9l1.5 1.5 2.5-2.5" />
      <path d="M14.5 9.5h1.5" />
      <path d="M8.5 15l1.5 1.5 2.5-2.5" />
      <path d="M14.5 15.5h1.5" />
    </>
  ),
};

export function ActivityIcon({ type }: { type: ActivityType }) {
  return <LineIcon className="activity-icon">{PATHS[type]}</LineIcon>;
}

/** Other line icons in the same style, for the scoring rules on Settings. */
const EXTRA = {
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  // "Do not double dip": a no-entry circle.
  once: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </>
  ),
  honor: (
    <>
      <path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
} as const;

export function ExtraIcon({ name }: { name: keyof typeof EXTRA }) {
  return <LineIcon className="activity-icon">{EXTRA[name]}</LineIcon>;
}

function LineIcon({ className, children }: { className: string; children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
