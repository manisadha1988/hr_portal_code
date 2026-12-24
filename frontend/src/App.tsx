import { useState } from "react";
import { LoginPage } from "./features/auth/LoginPage";
import { ProductionDashboard } from "./features/dashboard/ProductionDashboard";

export default function App() {
  const [authenticated, setAuthenticated] = useState(false);
  return authenticated ? <ProductionDashboard onLogout={() => setAuthenticated(false)} /> : <LoginPage onLogin={() => setAuthenticated(true)} />;
}
