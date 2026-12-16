import { Outlet } from "react-router";
import BottomNav from "./BottomNav";

function MainLayout() {
  return (
    <div className="w-full max-w-96 h-dvh sm:max-h-[820px] flex flex-col bg-surface overflow-hidden">
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        <Outlet />
      </div>

      <BottomNav />
    </div>
  );
}

export default MainLayout;
