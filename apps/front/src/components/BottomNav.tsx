import { NavLink } from "react-router";
import { APP_ROUTES } from "../routes/routes";

interface NavItem {
  label: string;
  to: string;
  exact?: boolean;
}

const NAV_ITEMS: readonly NavItem[] = [
  { label: "Vender", to: APP_ROUTES.calculator },
  { label: "Caja", to: APP_ROUTES.cashAndFinances, exact: true },
  { label: "Fiado", to: APP_ROUTES.fiado },
  { label: "Stock", to: APP_ROUTES.stock },
  { label: "Historial", to: APP_ROUTES.history },
  { label: "Equipo", to: APP_ROUTES.team },
];

function BottomNav() {
  return (
    <nav
      aria-label="Navegación principal"
      className="shrink-0 w-full bg-white border-t-3 border-black grid grid-cols-6 divide-x-2 divide-black"
    >
      {NAV_ITEMS.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.exact}
          className={({ isActive }) =>
            `relative min-h-13 px-0.5 py-2 flex items-center justify-center font-mono text-[9px] sm:text-[10px] font-bold uppercase tracking-tight whitespace-nowrap select-none touch-manipulation transition-colors ${
              isActive
                ? "bg-black text-white"
                : "bg-white text-black hover:bg-surface active:bg-lilac-light"
            }`
          }
        >
          {({ isActive }) => (
            <>
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-1 bg-yellow-neo"
                />
              )}
              <span>{item.label}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

export default BottomNav;
