import { Navigate, Route, Routes } from "react-router-dom";
import { DealsPage, LoginPage, Shell, TasksPage } from "./components/AppScreens";
import { useDemo } from "./lib/demo-context";

function Protected({ children }: { children: React.ReactNode }) {
  const { currentUser } = useDemo();
  if (!currentUser) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LoginPage />} />
      <Route
        element={
          <Protected>
            <Shell />
          </Protected>
        }
      >
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/deals" element={<DealsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
