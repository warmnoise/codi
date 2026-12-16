import { useNavigate } from "react-router";
import OperationDetails from "../../components/OperationDetails";
import PaymentStatusCard from "../../components/PaymentStatusCard";
import TotalToPay from "../../components/TotalToPay";
import closeIcon from "../../icons/close.svg";
import { APP_ROUTES, type PaymentRouteState } from "../../routes/routes";
import { generateIdempotencyKey } from "../../services/apiConfig";
import type { OperationDetailItem } from "../../utils/paymentTypes";
import RejectedActions from "./components/RejectedActions";

interface PaymentRejectedProps {
  amount?: number;
  concept?: string;
  transactionId?: string;
  taxesLabel?: string;
}

function PaymentRejected({
  amount = 200,
  concept = "PAGO GANSITOS",
  transactionId = "69676769",
  taxesLabel = "IVA INCLUIDO (16%)",
}: PaymentRejectedProps) {
  const navigate = useNavigate();

  const operationItems: OperationDetailItem[] = [
    { label: "CONCEPTO", value: concept },
    { label: "IMPUESTOS", value: taxesLabel },
    { label: "TRANSACCIÓN", value: transactionId },
  ];

  function handleRetry() {
    const routeState: PaymentRouteState = {
      amount,
      concept,
      idempotencyKey: generateIdempotencyKey("qr"),
    };

    navigate(APP_ROUTES.qr, { state: routeState });
  }

  function handleBackToTerminal() {
    navigate(APP_ROUTES.calculator);
  }

  return (
    <main className="w-full max-w-96 h-dvh sm:max-h-[820px] flex flex-col bg-surface overflow-hidden">
      <TotalToPay
        amount={amount}
        title="PAGO RECHAZADO"
        bgClassName="bg-pink-neo"
      />

      <OperationDetails items={operationItems} />

      <PaymentStatusCard
        iconSrc={closeIcon}
        iconBgClassName="bg-pink-neo"
        title="No se completó el pago"
        description="La entidad bancaria rechazó esta operación."
        note="Puedes reintentar el cobro o elegir otro método de pago."
      />

      <RejectedActions
        onRetry={handleRetry}
        onChooseOtherMethod={handleBackToTerminal}
        onCancel={handleBackToTerminal}
      />
    </main>
  );
}

export default PaymentRejected;
