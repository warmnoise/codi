import { Navigate, Route, Routes, useLocation } from "react-router";
import MainLayout from "./components/MainLayout";
import MobileViewportGuard from "./components/MobileViewportGuard";
import { AuthProvider } from "./context/AuthProvider";
import { CashMovementsProvider } from "./context/CashMovementsProvider";
import Login from "./pages/auth/Login";
import Calculator from "./pages/calculator/Calculator";
import CashAndFinances from "./pages/cashAndFinances/CashAndFinances";
import Fiado from "./pages/fiado/Fiado";
import History from "./pages/history/History";
import PaymentApproved from "./pages/paymentApproved/PaymentApproved";
import PaymentConfirmation from "./pages/paymentConfirmation/PaymentConfirmation";
import PaymentRejected from "./pages/paymentRejected/PaymentRejected";
import QRWindow from "./pages/QRWindow/QRWindow";
import Stock from "./pages/stock/Stock";
import Team from "./pages/team/Team";
import { APP_ROUTES, type PaymentRouteState } from "./routes/routes";

function isValidPaymentRouteState(state: unknown): state is PaymentRouteState {
  if (typeof state !== "object" || state === null) return false;

  const candidate = state as Partial<PaymentRouteState>;
  return (
    typeof candidate.amount === "number" &&
    Number.isFinite(candidate.amount) &&
    candidate.amount > 0
  );
}

function usePaymentRouteState(): PaymentRouteState | null {
  const location = useLocation();
  return isValidPaymentRouteState(location.state) ? location.state : null;
}

function QRWindowRoute() {
  const state = usePaymentRouteState();

  if (!state) {
    return <Navigate to={APP_ROUTES.calculator} replace />;
  }

  return (
    <QRWindow
      amount={state.amount}
      concept={state.concept}
      transactionId={state.transactionId}
      idempotencyKey={state.idempotencyKey}
    />
  );
}

function PaymentConfirmationRoute() {
  const state = usePaymentRouteState();

  return (
    <PaymentConfirmation
      amount={state?.amount}
      concept={state?.concept}
      transactionId={state?.transactionId}
      paymentIntentId={state?.paymentIntentId}
    />
  );
}

function PaymentApprovedRoute() {
  const state = usePaymentRouteState();

  return (
    <PaymentApproved
      amount={state?.amount}
      concept={state?.concept}
      transactionId={state?.transactionId}
    />
  );
}

function PaymentRejectedRoute() {
  const state = usePaymentRouteState();

  return (
    <PaymentRejected
      amount={state?.amount}
      concept={state?.concept}
      transactionId={state?.transactionId}
    />
  );
}

export default function App() {
  return (
    <MobileViewportGuard>
      <AuthProvider>
        <CashMovementsProvider>
          <div className="min-h-dvh flex justify-center sm:items-center bg-surface">
            <Routes>
              <Route element={<MainLayout />}>
                <Route path={APP_ROUTES.cashAndFinances} element={<CashAndFinances />} />
                <Route path={APP_ROUTES.calculator} element={<Calculator />} />
                <Route path={APP_ROUTES.fiado} element={<Fiado />} />
                <Route path={APP_ROUTES.stock} element={<Stock />} />
                <Route path={APP_ROUTES.history} element={<History />} />
                <Route path={APP_ROUTES.team} element={<Team />} />
              </Route>

              <Route path={APP_ROUTES.login} element={<Login />} />
              <Route path={APP_ROUTES.qr} element={<QRWindowRoute />} />
              <Route
                path={APP_ROUTES.paymentConfirmation}
                element={<PaymentConfirmationRoute />}
              />
              <Route
                path={APP_ROUTES.paymentApproved}
                element={<PaymentApprovedRoute />}
              />
              <Route
                path={APP_ROUTES.paymentRejected}
                element={<PaymentRejectedRoute />}
              />
              <Route
                path="*"
                element={<Navigate to={APP_ROUTES.cashAndFinances} replace />}
              />
            </Routes>
          </div>
        </CashMovementsProvider>
      </AuthProvider>
    </MobileViewportGuard>
  );
}
