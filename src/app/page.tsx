"use client";

import { ChangeEvent, Fragment, MouseEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_SYNC_NAMESPACE,
  patchTask,
  getRewards,
  getWeeklyPlanner,
  getSyncNamespace,
  listenToTasks,
  updateRewards,
  updateWeeklyPlanner,
  upsertTask,
} from "@/lib/firebase";
import {
  applyMomentumDecay,
  calculateLevel,
  getDogEnvironment,
  pointsToNextLevel,
  splitIntoMicroSteps,
} from "@/lib/taskUtils";
import { usePomodoro } from "@/hooks/usePomodoro";
import { RewardState, Task, WeeklyPlanner, WeeklyPlannerBlock } from "@/lib/types";

const START_POINTS = 5;
const POMODORO_POINTS = 10;
const COMPLETE_POINTS = 20;
const HYDRATION_POINTS = 2;
const QUICK_START_SECONDS = 5 * 60;
const TWO_MIN_SECONDS = 2 * 60;
const WATER_REMINDER_MS = 58 * 60 * 1000;
const IDLE_NUDGE_MS = 70 * 1000;
const WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEK_TIME_SLOTS = ["07:00", "07:30", "08:30", "09:30", "10:00", "11:00", "14:00", "15:00", "16:00"];

type DogMood = "sleepy" | "alert" | "calm" | "happy";
type TaskPriority = "big" | "medium" | "small";
type SoundPreset = "off" | "rain" | "cafe" | "white_noise" | "custom";
type ExerciseChecklist = {
  brush: boolean;
  vacuum: boolean;
  workout: boolean;
  weightLogged: boolean;
};

const OPEN_MESSAGES = [
  "Pravallika, ready for a small step?",
  "You’re doing better than you think.",
  "One small step is enough today.",
];

const DOG_TAP_MESSAGES = [
  "You’ve got this, Pravallika.",
  "Let’s just try 2 minutes.",
  "Starting is enough, Pravallika.",
];

const COMPLETE_MESSAGES = [
  "Nice work, Pravallika ✨",
  "That was a strong step.",
  "Great momentum, keep it gentle.",
];

const SOUND_LINKS: Record<Exclude<SoundPreset, "off" | "custom">, string> = {
  rain: "https://www.youtube.com/results?search_query=rain+soundscape",
  cafe: "https://www.youtube.com/results?search_query=cafe+ambience",
  white_noise: "https://www.youtube.com/results?search_query=white+noise+focus",
};

const emptyRewardState: RewardState = {
  points: 0,
  streakDays: 0,
  level: 1,
  dogXp: 0,
  momentum: 0,
  momentumUpdatedAt: Date.now(),
  lastActiveTaskId: "",
  soundEnabled: false,
  soundscapePreset: "off",
  soundscapeUrl: "",
  updatedAt: Date.now(),
};

function pickOne(messages: string[]) {
  return messages[Math.floor(Math.random() * messages.length)];
}

function classifyTask(task: Task): TaskPriority {
  const upper = task.title.toUpperCase();
  if (upper.startsWith("[BIG]")) return "big";
  if (upper.startsWith("[MEDIUM]")) return "medium";
  if (upper.startsWith("[SMALL]")) return "small";
  if (task.microSteps.length >= 4) return "big";
  if (task.microSteps.length >= 3) return "medium";
  return "small";
}

function stripPriorityPrefix(title: string): string {
  return title.replace(/^\[(BIG|MEDIUM|SMALL)\]\s*/i, "");
}

function createDefaultPlanner(): WeeklyPlanner {
  const blocks: WeeklyPlannerBlock[] = [];
  for (const day of WEEK_DAYS) {
    for (const time of WEEK_TIME_SLOTS) {
      blocks.push({
        id: `${day}-${time}`,
        day,
        time,
        taskId: "",
        note: "",
      });
    }
  }

  return {
    blocks,
    updatedAt: Date.now(),
  };
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<"workspace" | "calendar" | "exercise">("workspace");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [input, setInput] = useState("");
  const [priorityInput, setPriorityInput] = useState<TaskPriority>("small");
  const [rewards, setRewards] = useState<RewardState>(emptyRewardState);
  const [dogMoodBoostUntil, setDogMoodBoostUntil] = useState(0);
  const [motivationMessage, setMotivationMessage] = useState(pickOne(OPEN_MESSAGES));
  const [showHydrationReminder, setShowHydrationReminder] = useState(false);
  const [showCompleteSparkle, setShowCompleteSparkle] = useState(false);
  const [showProcrastinationNudge, setShowProcrastinationNudge] = useState(false);
  const [dogLook, setDogLook] = useState({ x: 0, y: 0 });
  const [dogReact, setDogReact] = useState(false);
  const [soundPreset, setSoundPreset] = useState<SoundPreset>("off");
  const [customSoundUrl, setCustomSoundUrl] = useState("");
  const [weeklyPlanner, setWeeklyPlanner] = useState<WeeklyPlanner>(createDefaultPlanner());
  const [plannerDirty, setPlannerDirty] = useState(false);
  const [exerciseChecklist, setExerciseChecklist] = useState<ExerciseChecklist>({
    brush: false,
    vacuum: false,
    workout: false,
    weightLogged: false,
  });
  const [weightInput, setWeightInput] = useState("");
  const [weightHistory, setWeightHistory] = useState<Array<{ date: string; weight: string }>>([]);
  const [syncNamespace, setSyncNamespace] = useState(DEFAULT_SYNC_NAMESPACE);

  const grantPoints = useCallback(
    async (additional: number, momentumBoost = 6) => {
      const now = Date.now();
      const momentumNow = applyMomentumDecay(
        rewards.momentum ?? 0,
        rewards.momentumUpdatedAt ?? now,
        now
      );
      const nextPoints = rewards.points + additional;
      const nextState: RewardState = {
        ...rewards,
        points: nextPoints,
        level: calculateLevel(nextPoints),
        dogXp: (rewards.dogXp ?? 0) + additional,
        momentum: Math.min(100, momentumNow + momentumBoost),
        momentumUpdatedAt: now,
        updatedAt: now,
      };

      setRewards(nextState);
      await updateRewards(nextState);
    },
    [rewards]
  );

  const pomodoro = usePomodoro(() => {
    grantPoints(POMODORO_POINTS, 8).catch(console.error);
    setDogMoodBoostUntil(Date.now() + 3000);
  });

  useEffect(() => {
    const unsub = listenToTasks(setTasks);
    getRewards()
      .then((state) => {
        const now = Date.now();
        const hydrated = {
          ...emptyRewardState,
          ...state,
          momentum: applyMomentumDecay(state.momentum ?? 0, state.momentumUpdatedAt ?? now, now),
          momentumUpdatedAt: now,
          soundEnabled: false,
        };
        setRewards(hydrated);
        setSoundPreset((hydrated.soundscapePreset as SoundPreset) ?? "off");
        setCustomSoundUrl(hydrated.soundscapeUrl ?? "");
      })
      .catch(console.error);

    getWeeklyPlanner()
      .then((planner) => {
        if (planner?.blocks?.length) {
          setWeeklyPlanner(planner);
        }
      })
      .catch(console.error);

    return () => unsub();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = window.localStorage.getItem("lastActiveTaskId");
    if (stored) setRewards((prev) => ({ ...prev, lastActiveTaskId: stored }));

    setSyncNamespace(getSyncNamespace());

    const storedChecklist = window.localStorage.getItem("exerciseChecklist");
    if (storedChecklist) {
      setExerciseChecklist(JSON.parse(storedChecklist) as ExerciseChecklist);
    }
    const storedWeights = window.localStorage.getItem("weightHistory");
    if (storedWeights) {
      setWeightHistory(JSON.parse(storedWeights) as Array<{ date: string; weight: string }>);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (rewards.lastActiveTaskId) {
      window.localStorage.setItem("lastActiveTaskId", rewards.lastActiveTaskId);
    }
  }, [rewards.lastActiveTaskId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("syncNamespace", syncNamespace.trim() || DEFAULT_SYNC_NAMESPACE);
  }, [syncNamespace]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("exerciseChecklist", JSON.stringify(exerciseChecklist));
  }, [exerciseChecklist]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("weightHistory", JSON.stringify(weightHistory));
  }, [weightHistory]);

  useEffect(() => {
    const waterTimer = setInterval(() => setShowHydrationReminder(true), WATER_REMINDER_MS);
    return () => clearInterval(waterTimer);
  }, []);

  useEffect(() => {
    const markActive = () => setShowProcrastinationNudge(false);
    window.addEventListener("pointerdown", markActive);
    window.addEventListener("keydown", markActive);

    const idleTimer = setInterval(() => {
      if (!pomodoro.isRunning) {
        setMotivationMessage("Pravallika, let’s just try 2 minutes.");
        setDogMoodBoostUntil(Date.now() + 2000);
        setShowProcrastinationNudge(true);
      }
    }, IDLE_NUDGE_MS);

    return () => {
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      clearInterval(idleTimer);
    };
  }, [pomodoro.isRunning]);

  const activeTask = useMemo(() => tasks.find((t) => t.status !== "done") ?? null, [tasks]);

  const resumeTask = useMemo(() => {
    if (!rewards.lastActiveTaskId) return null;
    return tasks.find((t) => t.id === rewards.lastActiveTaskId && t.status !== "done") ?? null;
  }, [rewards.lastActiveTaskId, tasks]);

  const prioritized = useMemo(() => {
    const open = tasks.filter((t) => t.status !== "done");
    const big = open.filter((t) => classifyTask(t) === "big").slice(0, 1);
    const medium = open.filter((t) => classifyTask(t) === "medium").slice(0, 3);
    const small = open.filter((t) => classifyTask(t) === "small").slice(0, 5);
    return { big, medium, small };
  }, [tasks]);

  const activeFromPlan = prioritized.big[0] ?? activeTask;

  const completedToday = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    return tasks.filter((t) => t.status === "done" && (t.completedAt ?? 0) >= startOfDay.getTime()).length;
  }, [tasks]);

  const progressPercent = useMemo(() => {
    if (!tasks.length) return 0;
    const done = tasks.filter((t) => t.status === "done").length;
    return Math.round((done / tasks.length) * 100);
  }, [tasks]);

  const momentumNow = useMemo(
    () => applyMomentumDecay(rewards.momentum ?? 0, rewards.momentumUpdatedAt ?? Date.now(), Date.now()),
    [rewards.momentum, rewards.momentumUpdatedAt]
  );

  const dogLevel = useMemo(() => Math.max(1, Math.floor((rewards.dogXp ?? 0) / 120) + 1), [rewards.dogXp]);

  const dogMood: DogMood = useMemo(() => {
    if (Date.now() < dogMoodBoostUntil) return "happy";
    if (activeFromPlan?.status === "in_progress" && pomodoro.isRunning && !pomodoro.isBreak) return "calm";
    if (activeFromPlan?.status === "in_progress") return "alert";
    return "sleepy";
  }, [activeFromPlan?.status, dogMoodBoostUntil, pomodoro.isBreak, pomodoro.isRunning]);

  const tasksById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const task of tasks) {
      map.set(task.id, task);
    }
    return map;
  }, [tasks]);

  const plannerByDayAndTime = useMemo(() => {
    const map = new Map<string, WeeklyPlannerBlock>();
    for (const block of weeklyPlanner.blocks) {
      map.set(`${block.day}-${block.time}`, block);
    }
    return map;
  }, [weeklyPlanner.blocks]);

  const todayDay = useMemo(() => {
    const idx = (new Date().getDay() + 6) % 7;
    return WEEK_DAYS[idx];
  }, []);

  const todayBlocks = useMemo(
    () => WEEK_TIME_SLOTS.map((time) => plannerByDayAndTime.get(`${todayDay}-${time}`) ?? null),
    [plannerByDayAndTime, todayDay]
  );

  async function addTask() {
    const title = input.trim();
    if (!title) return;

    const prefixed = `[${priorityInput.toUpperCase()}] ${title}`;
    const microSteps = splitIntoMicroSteps(title);

    await upsertTask({
      userId: "demo-user",
      title: prefixed,
      microSteps,
      activeStepIndex: 0,
      status: "todo",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    setInput("");
    setMotivationMessage("Nice capture, Pravallika. Ready when you are.");
  }

  async function startTask(task: Task, focusSeconds?: number) {
    if (task.status === "todo") {
      await patchTask(task.id, { status: "in_progress", startedAt: Date.now() });
      await grantPoints(START_POINTS, 7);
    }

    setRewards((prev) => ({ ...prev, lastActiveTaskId: task.id }));
    await updateRewards({ lastActiveTaskId: task.id });
    setMotivationMessage("Let’s go, I’m here with you.");
    setDogMoodBoostUntil(Date.now() + 2300);
    setShowProcrastinationNudge(false);
    pomodoro.startFocus(focusSeconds);
  }

  async function completeTask(task: Task) {
    await patchTask(task.id, {
      status: "done",
      completedAt: Date.now(),
      activeStepIndex: task.microSteps.length,
    });

    await grantPoints(COMPLETE_POINTS, 12);
    setMotivationMessage(pickOne(COMPLETE_MESSAGES));
    setShowCompleteSparkle(true);
    setDogMoodBoostUntil(Date.now() + 4500);
    setTimeout(() => setShowCompleteSparkle(false), 1600);
    pomodoro.resetToFocus();
  }

  async function onDogTap() {
    setMotivationMessage(pickOne(DOG_TAP_MESSAGES));
    setDogMoodBoostUntil(Date.now() + 2200);
    setDogReact(true);
    setTimeout(() => setDogReact(false), 800);
  }

  function onDogMove(event: MouseEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const relX = ((event.clientX - rect.left) / rect.width - 0.5) * 10;
    const relY = ((event.clientY - rect.top) / rect.height - 0.5) * 8;
    setDogLook({ x: relX, y: relY });
  }

  async function startTwoMinuteMode() {
    if (activeFromPlan) {
      await startTask(activeFromPlan, TWO_MIN_SECONDS);
      return;
    }
    setMotivationMessage("Add one tiny task, then we’ll do 2 minutes.");
  }

  async function completeHydrationReminder() {
    setShowHydrationReminder(false);
    await grantPoints(HYDRATION_POINTS, 2);
    setMotivationMessage("Nice reset. Back when ready.");
  }

  async function saveSoundscape(preset: SoundPreset, url?: string) {
    setSoundPreset(preset);
    if (typeof url === "string") setCustomSoundUrl(url);
    await updateRewards({
      soundEnabled: false,
      soundscapePreset: preset,
      soundscapeUrl: url ?? customSoundUrl,
    });
  }

  function updatePlannerBlock(day: string, time: string, patch: Partial<WeeklyPlannerBlock>) {
    setWeeklyPlanner((prev) => {
      const nextBlocks = prev.blocks.map((block) => {
        if (block.day === day && block.time === time) {
          return { ...block, ...patch };
        }
        return block;
      });

      return {
        ...prev,
        blocks: nextBlocks,
        updatedAt: Date.now(),
      };
    });
    setPlannerDirty(true);
  }

  async function savePlanner() {
    await updateWeeklyPlanner(weeklyPlanner);
    setPlannerDirty(false);
    setMotivationMessage("Weekly calendar saved. Nice planning, Pravallika.");
  }

  async function saveSyncNamespace() {
    const value = syncNamespace.trim() || DEFAULT_SYNC_NAMESPACE;
    if (typeof window !== "undefined") {
      window.localStorage.setItem("syncNamespace", value);
    }
    setSyncNamespace(value);
    setMotivationMessage(`Sync space set to ${value}. Use the same value on all devices.`);
    await updateRewards({});
  }

  function applyFixedRoutine() {
    const fixedMap = new Map<string, string>();

    for (const day of WEEK_DAYS) {
      fixedMap.set(`${day}-07:00`, "Fixed: Brush + vacuum room");
      fixedMap.set(`${day}-07:30`, "Fixed: Exercise (7:30-8:30)");
      fixedMap.set(`${day}-08:30`, "Fixed: Log body weight");
      fixedMap.set(`${day}-09:30`, "Fixed: Breakfast");
      fixedMap.set(`${day}-10:00`, "Fixed: Lab work");
    }

    fixedMap.set("Tue-14:00", "Fixed: Project meeting (2-5 PM)");
    fixedMap.set("Wed-09:30", "Fixed: Meeting with professor (9:30-11 AM)");
    fixedMap.set("Wed-15:00", "Fixed: Collaborators meeting (3-4 PM)");
    fixedMap.set("Fri-14:00", "Fixed: Research scholars meeting (2-5 PM)");

    setWeeklyPlanner((prev) => {
      const blocks = prev.blocks.map((block) => {
        const note = fixedMap.get(`${block.day}-${block.time}`);
        if (!note) return block;
        return { ...block, note };
      });

      return { ...prev, blocks, updatedAt: Date.now() };
    });
    setPlannerDirty(true);
    setMotivationMessage("Your fixed weekly routine is loaded. You can still tweak any slot.");
  }

  function toggleExerciseItem(key: keyof ExerciseChecklist) {
    setExerciseChecklist((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function logWeight() {
    const value = weightInput.trim();
    if (!value) return;
    const date = new Date().toISOString().slice(0, 10);
    setWeightHistory((prev) => [{ date, weight: value }, ...prev.filter((x) => x.date !== date)].slice(0, 14));
    setExerciseChecklist((prev) => ({ ...prev, weightLogged: true }));
    setWeightInput("");
    await grantPoints(3, 2);
    setMotivationMessage("Weight logged. Great consistency.");
  }

  function openSoundscape() {
    const link = soundPreset === "custom" ? customSoundUrl : soundPreset === "off" ? "" : SOUND_LINKS[soundPreset];
    if (!link) return;
    window.open(link, "_blank", "noopener,noreferrer");
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-7xl p-4 sm:p-6">
      <section className="card interactive-card mb-4 top-strip">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <h1 className="text-3xl font-bold text-indigo-950">Pravallika, ready for a small step?</h1>
          <p className="motivation-pill">{motivationMessage}</p>
        </div>

        <div className="soft-progress mt-4">
          <div style={{ width: `${momentumNow}%` }} />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 text-base sm:grid-cols-5">
          <Stat label="Momentum" value={`${Math.round(momentumNow)}%`} />
          <Stat label="Today" value={`${completedToday} done`} />
          <Stat label="Progress" value={`${progressPercent}%`} />
          <Stat label="Points" value={`${rewards.points}`} />
          <Stat label="Dog Lv" value={`${dogLevel}`} />
        </div>
      </section>

      <div className="mb-4 flex gap-2">
        <button
          className={`btn-secondary ${activeTab === "workspace" ? "tab-active" : ""}`}
          onClick={() => setActiveTab("workspace")}
          aria-pressed={activeTab === "workspace"}
        >
          Workspace
        </button>
        <button
          className={`btn-secondary ${activeTab === "calendar" ? "tab-active" : ""}`}
          onClick={() => setActiveTab("calendar")}
          aria-pressed={activeTab === "calendar"}
        >
          Weekly Calendar
        </button>
        <button
          className={`btn-secondary ${activeTab === "exercise" ? "tab-active" : ""}`}
          onClick={() => setActiveTab("exercise")}
          aria-pressed={activeTab === "exercise"}
        >
          Exercise
        </button>
      </div>

      {activeTab === "workspace" && (
      <section className="workspace-rich-grid">
        <aside className="card interactive-card plan-column">
          <h2 className="text-2xl font-semibold text-indigo-950">Daily structure</h2>
          <p className="text-base text-indigo-900/80">1 Big • 3 Medium • 5 Small</p>

          <PriorityList title="Big (1)" tasks={prioritized.big} />
          <PriorityList title="Medium (3)" tasks={prioritized.medium} />
          <PriorityList title="Small (5)" tasks={prioritized.small} />

          <div className="mt-4 rounded-2xl border border-indigo-200/80 bg-white/70 p-3">
            <label className="mb-2 block text-sm font-semibold text-indigo-900">Add task</label>
            <div className="flex gap-2">
              <select
                value={priorityInput}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => setPriorityInput(e.target.value as TaskPriority)}
                className="rounded-xl border border-indigo-200 bg-white px-2 text-sm text-indigo-900"
              >
                <option value="big">Big</option>
                <option value="medium">Medium</option>
                <option value="small">Small</option>
              </select>
              <input
                value={input}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setInput(e.target.value)}
                placeholder="e.g., outline section 1"
                className="w-full rounded-xl border border-indigo-200 bg-white px-3 py-2 text-base text-indigo-950 outline-none ring-indigo-300 focus:ring-2"
              />
            </div>
            <button className="btn-primary mt-3 w-full" onClick={addTask}>
              Add task
            </button>
          </div>
        </aside>

        <section className="card interactive-card main-focus-zone">
          <h2 className="text-3xl font-semibold text-indigo-950">Main focus</h2>

          {!activeFromPlan ? (
            <p className="mt-3 text-lg text-indigo-900/75">No task yet. Add one on the left and start in 5 seconds.</p>
          ) : (
            <>
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="text-2xl font-semibold text-indigo-950">{stripPriorityPrefix(activeFromPlan.title)}</p>
                {showCompleteSparkle && <span className="sparkle-badge">✨ completed</span>}
              </div>

              <ul className="mt-3 space-y-2">
                {activeFromPlan.microSteps.slice(0, 3).map((step, idx) => {
                  const isDone = idx < activeFromPlan.activeStepIndex;
                  const isActive = idx === activeFromPlan.activeStepIndex;
                  return (
                    <li
                      key={step + idx}
                      className={`rounded-2xl border px-3 py-2 text-base transition-all duration-300 ${
                        isDone
                          ? "border-emerald-300 bg-emerald-100/75"
                          : isActive
                            ? "border-indigo-300 bg-indigo-100/80 glow-active"
                            : "border-sky-200 bg-white/80"
                      }`}
                    >
                      {step}
                    </li>
                  );
                })}
              </ul>

              <div className="timer-display">{pomodoro.label}</div>
              <div className="soft-progress">
                <div style={{ width: `${pomodoro.progressPercent}%` }} />
              </div>

              <div className="mt-4 flex flex-wrap gap-3">
                <button className="btn-primary btn-large" onClick={() => startTask(activeFromPlan)}>
                  Start now
                </button>
                <button className="btn-secondary" onClick={startTwoMinuteMode}>
                  Start 2-min mode
                </button>
                <button className="btn-secondary" onClick={() => startTask(activeFromPlan, QUICK_START_SECONDS)}>
                  Quick 5-min start
                </button>
                <button className="btn-secondary" onClick={pomodoro.pause}>
                  Pause
                </button>
                <button className="btn-secondary" onClick={() => completeTask(activeFromPlan)}>
                  Mark complete
                </button>
              </div>
            </>
          )}

          {(showProcrastinationNudge || (!pomodoro.isRunning && !!activeFromPlan)) && (
            <div className="nudge-card mt-4">
              <p className="text-base text-indigo-900">Pravallika, let’s just try 2 minutes.</p>
              <button className="btn-primary mt-2" onClick={startTwoMinuteMode}>
                Start 2-min mode
              </button>
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <section
            className="card interactive-card dog-area"
            onClick={onDogTap}
            onMouseMove={onDogMove}
            onMouseEnter={() => setDogMoodBoostUntil(Date.now() + 1500)}
          >
            <p className="text-base text-indigo-900/85">Dog companion • {dogMood}</p>
            <p className="text-sm text-indigo-900/70">{getDogEnvironment(dogLevel)}</p>
            <button className="btn-secondary mt-2" onClick={onDogTap}>
              Pet companion
            </button>
            <div
              className={`dog-companion ${
                dogMood === "sleepy" ? "dog-sleepy" : dogMood === "alert" ? "dog-alert" : dogMood === "happy" ? "dog-happy" : ""
              } ${dogReact ? "dog-react" : ""}`}
              style={{ transform: `translate(${dogLook.x}px, ${dogLook.y}px)` }}
            >
              <DogIllustration mood={dogMood} />
            </div>
            <p className="mt-24 text-sm text-indigo-800/70">Tap me anytime for encouragement.</p>
          </section>

          <section className="card interactive-card">
            <h3 className="text-xl font-semibold text-indigo-950">Sync across devices</h3>
            <p className="text-sm text-indigo-900/70">Use the same sync name on PC, laptop, iPad, and phone.</p>
            <input
              value={syncNamespace}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setSyncNamespace(e.target.value)}
              placeholder="pravallika-main"
              className="mt-2 w-full rounded-xl border border-indigo-200 bg-white px-3 py-2 text-base text-indigo-900"
            />
            <div className="mt-2 flex gap-2">
              <button className="btn-primary" onClick={saveSyncNamespace}>
                Save sync name
              </button>
            </div>
            <p className="mt-2 text-xs text-indigo-900/65">Current sync space: {syncNamespace || DEFAULT_SYNC_NAMESPACE}</p>
          </section>

          {!!resumeTask && (
            <section className="card interactive-card">
              <h3 className="text-xl font-semibold text-indigo-950">Resume</h3>
              <p className="mt-1 text-base text-indigo-900/75">{stripPriorityPrefix(resumeTask.title)}</p>
              <button className="btn-primary mt-3" onClick={() => startTask(resumeTask)}>
                Resume task
              </button>
            </section>
          )}

          <section className="card interactive-card">
            <h3 className="text-xl font-semibold text-indigo-950">Soundscapes (optional)</h3>
            <p className="text-sm text-indigo-900/70">Off by default. Open in a new tab if you want ambiance.</p>

            <select
              value={soundPreset}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => {
                const next = e.target.value as SoundPreset;
                setSoundPreset(next);
              }}
              className="mt-2 w-full rounded-xl border border-indigo-200 bg-white px-3 py-2 text-base text-indigo-900"
            >
              <option value="off">Off</option>
              <option value="rain">Rain</option>
              <option value="cafe">Café</option>
              <option value="white_noise">White noise</option>
              <option value="custom">Custom link</option>
            </select>

            {soundPreset === "custom" && (
              <input
                value={customSoundUrl}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setCustomSoundUrl(e.target.value)}
                placeholder="Paste YouTube/audio link"
                className="mt-2 w-full rounded-xl border border-indigo-200 bg-white px-3 py-2 text-base text-indigo-900"
              />
            )}

            <div className="mt-2 flex gap-2">
              <button
                className="btn-secondary"
                onClick={() => saveSoundscape(soundPreset, soundPreset === "custom" ? customSoundUrl : undefined)}
              >
                Save
              </button>
              <button className="btn-primary" onClick={openSoundscape} disabled={soundPreset === "off"}>
                Open
              </button>
            </div>
            <p className="mt-2 text-xs text-indigo-900/65">{pointsToNextLevel(rewards.points)} points to next level.</p>
          </section>
        </aside>
      </section>
      )}

      {activeTab === "workspace" && (
      <section className="card interactive-card mt-4">
        <h3 className="text-2xl font-semibold text-indigo-950">Today’s time blocks ({todayDay})</h3>
        <p className="text-sm text-indigo-900/70">Editable quick planner for today. Changes sync when you click Save week plan in the calendar tab.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {WEEK_TIME_SLOTS.map((time, idx) => {
            const block = todayBlocks[idx];
            return (
              <div key={time} className="rounded-2xl border border-indigo-200 bg-white/80 p-3">
                <p className="text-sm font-semibold text-indigo-800">{time}</p>
                <select
                  value={block?.taskId ?? ""}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                    updatePlannerBlock(todayDay, time, { taskId: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-xs text-indigo-900"
                >
                  <option value="">Open block</option>
                  {tasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {stripPriorityPrefix(task.title)}
                    </option>
                  ))}
                </select>
                <input
                  value={block?.note ?? ""}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    updatePlannerBlock(todayDay, time, { note: e.target.value })
                  }
                  placeholder="Note"
                  className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-xs text-indigo-900"
                />
              </div>
            );
          })}
        </div>
      </section>
      )}

      {activeTab === "calendar" && (
        <section className="card interactive-card mt-1">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-2xl font-semibold text-indigo-950">Weekly calendar</h3>
              <p className="text-sm text-indigo-900/70">Editable plan for the full week. Assign a task or add a note for each slot.</p>
            </div>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={applyFixedRoutine}>Apply fixed routine</button>
              <button className="btn-primary" onClick={savePlanner} disabled={!plannerDirty}>
                {plannerDirty ? "Save week plan" : "Saved"}
              </button>
            </div>
          </div>

          <div className="weekly-calendar-grid mt-4">
            <div className="week-cell week-head">Time</div>
            {WEEK_DAYS.map((day) => (
              <div className="week-cell week-head" key={day}>{day}</div>
            ))}

            {WEEK_TIME_SLOTS.map((time) => (
              <Fragment key={`row-${time}`}>
                <div className="week-cell week-time" key={`time-${time}`}>{time}</div>
                {WEEK_DAYS.map((day) => {
                  const block = plannerByDayAndTime.get(`${day}-${time}`);
                  return (
                    <div className="week-cell week-slot" key={`${day}-${time}`}>
                      <select
                        value={block?.taskId ?? ""}
                        onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                          updatePlannerBlock(day, time, { taskId: e.target.value })
                        }
                        className="w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-xs text-indigo-900"
                      >
                        <option value="">Open block</option>
                        {tasks.map((task) => (
                          <option key={task.id} value={task.id}>
                            {stripPriorityPrefix(task.title)}
                          </option>
                        ))}
                      </select>
                      <input
                        value={block?.note ?? ""}
                        onChange={(e: ChangeEvent<HTMLInputElement>) =>
                          updatePlannerBlock(day, time, { note: e.target.value })
                        }
                        placeholder="Note"
                        className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-xs text-indigo-900"
                      />
                      {block?.taskId && tasksById.get(block.taskId) && (
                        <p className="mt-1 text-xs text-indigo-800/80">
                          {stripPriorityPrefix(tasksById.get(block.taskId)?.title ?? "")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </Fragment>
            ))}
          </div>
        </section>
      )}

      {activeTab === "exercise" && (
        <section className="card interactive-card mt-1">
          <h3 className="text-2xl font-semibold text-indigo-950">Exercise routine</h3>
          <p className="text-sm text-indigo-900/70">Daily flow: brush + vacuum → workout (7:30-8:30) → log weight.</p>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button className={`check-card ${exerciseChecklist.brush ? "check-card-done" : ""}`} onClick={() => toggleExerciseItem("brush")}>
              {exerciseChecklist.brush ? "✓" : "○"} Brush
            </button>
            <button className={`check-card ${exerciseChecklist.vacuum ? "check-card-done" : ""}`} onClick={() => toggleExerciseItem("vacuum")}>
              {exerciseChecklist.vacuum ? "✓" : "○"} Vacuum room
            </button>
            <button className={`check-card ${exerciseChecklist.workout ? "check-card-done" : ""}`} onClick={() => toggleExerciseItem("workout")}>
              {exerciseChecklist.workout ? "✓" : "○"} Exercise 7:30-8:30
            </button>
            <button className={`check-card ${exerciseChecklist.weightLogged ? "check-card-done" : ""}`} onClick={() => toggleExerciseItem("weightLogged")}>
              {exerciseChecklist.weightLogged ? "✓" : "○"} Weight logged
            </button>
          </div>

          <div className="mt-4 rounded-2xl border border-indigo-200 bg-white/80 p-3">
            <label className="text-sm font-semibold text-indigo-900">Add today’s weight</label>
            <div className="mt-2 flex gap-2">
              <input
                value={weightInput}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setWeightInput(e.target.value)}
                placeholder="e.g., 58.2 kg"
                className="w-full rounded-xl border border-indigo-200 bg-white px-3 py-2 text-base text-indigo-900"
              />
              <button className="btn-primary" onClick={logWeight}>Log</button>
            </div>
          </div>

          <div className="mt-4">
            <p className="text-sm font-semibold text-indigo-900">Recent weights</p>
            <ul className="mt-2 space-y-2">
              {weightHistory.length === 0 ? (
                <li className="text-sm text-indigo-900/60">No entries yet.</li>
              ) : (
                weightHistory.slice(0, 7).map((entry) => (
                  <li key={entry.date} className="rounded-xl border border-indigo-200 bg-white/80 px-3 py-2 text-sm text-indigo-900">
                    {entry.date}: {entry.weight}
                  </li>
                ))
              )}
            </ul>
          </div>
        </section>
      )}

      {showHydrationReminder && (
        <div className="hydration-toast">
          <p className="text-base font-semibold text-indigo-950">Time to drink some water 💧</p>
          <button className="btn-primary mt-3" onClick={completeHydrationReminder}>
            Done
          </button>
        </div>
      )}
    </main>
  );
}

function DogIllustration({ mood }: { mood: DogMood }) {
  return (
    <div className={`dog-art dog-art-${mood}`}>
      <div className="dog-ear dog-ear-left" />
      <div className="dog-ear dog-ear-right" />
      <div className="dog-head">
        <div className="dog-eye dog-eye-left" />
        <div className="dog-eye dog-eye-right" />
        <div className="dog-nose" />
      </div>
      <div className="dog-body" />
      <div className="dog-tail" />
    </div>
  );
}

function PriorityList({ title, tasks }: { title: string; tasks: Task[] }) {
  return (
    <div className="mt-4">
      <h4 className="text-lg font-semibold text-indigo-900">{title}</h4>
      {tasks.length === 0 ? (
        <p className="text-sm text-indigo-900/60">Not set yet</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {tasks.map((task) => (
            <li key={task.id} className="rounded-xl border border-indigo-200 bg-white/80 px-3 py-2 text-base text-indigo-900">
              {stripPriorityPrefix(task.title)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-sky-200 bg-white/80 p-3">
      <p className="text-sm text-indigo-900/70">{label}</p>
      <p className="mt-1 text-xl font-bold text-indigo-950">{value}</p>
    </div>
  );
}
