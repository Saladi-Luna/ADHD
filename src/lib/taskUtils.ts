export function splitIntoMicroSteps(input: string): string[] {
  const cleaned = input
    .split(/[\n,.;]/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (cleaned.length >= 2) {
    return cleaned.slice(0, 5);
  }

  const title = cleaned[0] || input.trim() || "Task";

  return [
    `Open and prepare: ${title}`,
    `Do first 10-minute action for: ${title}`,
    `Wrap up and note next action for: ${title}`,
  ];
}

export function calculateLevel(points: number): number {
  return Math.max(1, Math.floor(points / 100) + 1);
}

export function pointsToNextLevel(points: number): number {
  const nextLevelPoints = Math.ceil((points + 1) / 100) * 100;
  return nextLevelPoints - points;
}

export function applyMomentumDecay(
  momentum: number,
  lastUpdatedAt: number,
  now: number = Date.now()
): number {
  const elapsedHours = Math.max(0, (now - lastUpdatedAt) / (1000 * 60 * 60));
  const decay = elapsedHours * 1.8;
  return Math.max(0, Math.min(100, momentum - decay));
}

export function getDogEnvironment(level: number): string {
  if (level >= 8) return "Cozy cabin lights";
  if (level >= 5) return "Plants + warm rug";
  if (level >= 3) return "Reading lamp corner";
  return "Simple calm room";
}
