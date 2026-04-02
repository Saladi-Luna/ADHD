"use client";

import { useEffect, useMemo, useState } from "react";

const FOCUS_SECONDS = 25 * 60;
const BREAK_SECONDS = 5 * 60;

export function usePomodoro(onFocusCompleted?: () => void) {
  const [isRunning, setIsRunning] = useState(false);
  const [isBreak, setIsBreak] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(FOCUS_SECONDS);
  const [focusDuration, setFocusDuration] = useState(FOCUS_SECONDS);

  useEffect(() => {
    if (!isRunning) return;

    const timer = setInterval(() => {
      setSecondsLeft((prev: number) => {
        if (prev <= 1) {
          if (!isBreak) {
            onFocusCompleted?.();
          }

          const nextIsBreak = !isBreak;
          setIsBreak(nextIsBreak);
          return nextIsBreak ? BREAK_SECONDS : focusDuration;
        }

        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [focusDuration, isBreak, isRunning, onFocusCompleted]);

  const totalSeconds = isBreak ? BREAK_SECONDS : focusDuration;

  const progressPercent = useMemo(
    () => ((totalSeconds - secondsLeft) / totalSeconds) * 100,
    [secondsLeft, totalSeconds]
  );

  const label = useMemo(() => {
    const m = Math.floor(secondsLeft / 60)
      .toString()
      .padStart(2, "0");
    const s = (secondsLeft % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  }, [secondsLeft]);

  function start() {
    setIsRunning(true);
  }

  function startFocus(durationSeconds?: number) {
    setIsBreak(false);
    if (durationSeconds && durationSeconds > 0) {
      setFocusDuration(durationSeconds);
      setSecondsLeft(durationSeconds);
    } else {
      setFocusDuration(FOCUS_SECONDS);
      if (isBreak) {
        setSecondsLeft(FOCUS_SECONDS);
      }
    }
    setIsRunning(true);
  }

  function pause() {
    setIsRunning(false);
  }

  function resetToFocus() {
    setIsRunning(false);
    setIsBreak(false);
    setFocusDuration(FOCUS_SECONDS);
    setSecondsLeft(FOCUS_SECONDS);
  }

  return {
    isRunning,
    isBreak,
    secondsLeft,
    progressPercent,
    label,
    start,
    startFocus,
    pause,
    resetToFocus,
  };
}
