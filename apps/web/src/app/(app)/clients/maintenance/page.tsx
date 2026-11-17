import { redirect } from "next/navigation";

export default function MaintenancePage() {
  redirect("/tasks?view=recurring");
}
