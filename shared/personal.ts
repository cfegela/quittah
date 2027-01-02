// Personal activities: a player's own things to track. They aren't scored and only the player sees them.

export type PersonalFlag = "green" | "red";

export interface PersonalActivity {
  id: string;
  label: string;
  flag: PersonalFlag;
}

export const PERSONAL_LIMITS = { label: 40, perPlayer: 20 } as const;

export const FLAG_CHOICES: { value: PersonalFlag; label: string; hint: string }[] = [
  { value: "green", label: "Green flag", hint: "Something you want to do more" },
  { value: "red", label: "Red flag", hint: "Something you want to avoid" },
];

/** Check and tidy what a player entered. */
export function validatePersonal(raw: unknown): { label: string; flag: PersonalFlag } | { error: string } {
  const v = (raw ?? {}) as Record<string, unknown>;
  const label = typeof v.label === "string" ? v.label.trim().replace(/\s+/g, " ") : "";
  if (!label || label.length > PERSONAL_LIMITS.label) return { error: `Name must be 1–${PERSONAL_LIMITS.label} characters.` };
  if (v.flag !== "green" && v.flag !== "red") return { error: "Pick a green or red flag." };
  return { label, flag: v.flag };
}
