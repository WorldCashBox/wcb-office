import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { USERS, userById } from "../data/seed";
import { loadState, resetState, saveState } from "./storage";
import type { Deal, DemoState, Task, User } from "./types";

type DemoContextValue = {
  state: DemoState;
  currentUser: User | null;
  users: User[];
  setCurrentUserId: (id: string | null) => void;
  visibleTasks: Task[];
  visibleDeals: Deal[];
  addTask: (title: string) => void;
  setTaskStatus: (id: string, status: Task["status"]) => void;
  setDealStage: (id: string, stage: Deal["stage"]) => void;
  resetDemo: () => void;
};

const DemoContext = createContext<DemoContextValue | null>(null);

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DemoState>(() => loadState());

  useEffect(() => {
    saveState(state);
  }, [state]);

  const currentUser = useMemo(
    () => (state.currentUserId ? userById(state.currentUserId) ?? null : null),
    [state.currentUserId],
  );

  const visibleTasks = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.role === "boss") return state.tasks;
    return state.tasks.filter((t) => t.assigneeId === currentUser.id);
  }, [currentUser, state.tasks]);

  const visibleDeals = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.role === "boss") return state.deals;
    return state.deals.filter((d) => d.ownerId === currentUser.id);
  }, [currentUser, state.deals]);

  const setCurrentUserId = useCallback((id: string | null) => {
    setState((prev) => ({ ...prev, currentUserId: id }));
  }, []);

  const addTask = useCallback((title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    setState((prev) => {
      const assigneeId = prev.currentUserId ?? "u-boss";
      const task: Task = {
        id: `t-${Date.now()}`,
        title: trimmed,
        assigneeId,
        status: "open",
        due: new Date().toISOString().slice(0, 10),
      };
      return { ...prev, tasks: [task, ...prev.tasks] };
    });
  }, []);

  const setTaskStatus = useCallback((id: string, status: Task["status"]) => {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === id ? { ...t, status } : t)),
    }));
  }, []);

  const setDealStage = useCallback((id: string, stage: Deal["stage"]) => {
    setState((prev) => ({
      ...prev,
      deals: prev.deals.map((d) => (d.id === id ? { ...d, stage } : d)),
    }));
  }, []);

  const resetDemo = useCallback(() => {
    setState(resetState());
  }, []);

  const value: DemoContextValue = {
    state,
    currentUser,
    users: USERS,
    setCurrentUserId,
    visibleTasks,
    visibleDeals,
    addTask,
    setTaskStatus,
    setDealStage,
    resetDemo,
  };

  return <DemoContext.Provider value={value}>{children}</DemoContext.Provider>;
}

export function useDemo(): DemoContextValue {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error("useDemo outside DemoProvider");
  return ctx;
}
