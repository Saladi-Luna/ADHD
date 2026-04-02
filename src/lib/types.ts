export type TaskStatus = "todo" | "in_progress" | "done";

export interface Task {
  id: string;
  userId: string;
  title: string;
  microSteps: string[];
  activeStepIndex: number;
  status: TaskStatus;
  startedAt?: number;
  completedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface RewardState {
  points: number;
  streakDays: number;
  level: number;
  dogXp?: number;
  momentum?: number;
  momentumUpdatedAt?: number;
  lastActiveTaskId?: string;
  soundEnabled?: boolean;
  soundscapePreset?: "rain" | "cafe" | "white_noise" | "custom" | "off";
  soundscapeUrl?: string;
  updatedAt: number;
}

export interface WeeklyPlannerBlock {
  id: string;
  day: string;
  time: string;
  taskId?: string;
  note?: string;
}

export interface WeeklyPlanner {
  blocks: WeeklyPlannerBlock[];
  updatedAt: number;
}
