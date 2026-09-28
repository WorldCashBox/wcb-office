export type Role = "boss" | "manager";

export type User = {
  id: string;
  name: string;
  role: Role;
  title: string;
};

export type TaskStatus = "open" | "in_progress" | "done";

export type Task = {
  id: string;
  title: string;
  assigneeId: string;
  status: TaskStatus;
  due: string;
};

export type DealStage = "new" | "talk" | "proposal" | "won" | "lost";

export type Deal = {
  id: string;
  title: string;
  client: string;
  ownerId: string;
  amount: number;
  stage: DealStage;
};

export type DemoState = {
  version: 1;
  currentUserId: string | null;
  tasks: Task[];
  deals: Deal[];
};
