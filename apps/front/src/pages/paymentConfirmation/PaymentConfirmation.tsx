import { useEffect } from "react";
import { useNavigate } from "react-router";
import OperationDetails from "../../components/OperationDetails";
import PaymentStatusCard from "../../components/PaymentStatusCard";
import TotalToPay from "../../components/TotalToPay";
import clockIcon from "../../icons/clock.svg";
import { APP_ROUTES, type PaymentRouteState } from "../../routes/routes";
import type { OperationDetailItem } from "../../utils/paymentTypes";
import PaymentProgressBar from "./components/PaymentProgressBar";
import { usePaymentConfirmation } from "./hooks/usePaymentConfirmation";

interface PaymentConfirmationProps {
  amount?: number;
  concept?: string;
  transactionId?: string;
  paymentIntentId?: string;
  taxesLabel?: string;
}

function PaymentConfirmation({
  amount = 200,
  concept = "PAGO GANSITOS",
  transactionId = "69676769",
  paymentIntentId,
  taxesLabel = "IVA INCLUIDO (16%)",
}: PaymentConfirmationProps) {
  const navigate = useNavigate();
  const { status, statusMessage } = usePaymentConfirmation(
    transactionId,
    paymentIntentId,
  );

  useEffect(() => {
    if (status === "pending") return;

    const nextState: PaymentRouteState = {
      amount,
      concept,
      transactionId,
      paymentIntentId,
    };

    if (status === "approved") {
      navigate(APP_ROUTES.paymentApproved, { state: nextState, replace: true });
    } else if (status === "rejected") {
      navigate(APP_ROUTES.paymentRejected, { state: nextState, replace: true });
    }
  }, [amount, concept, navigate, paymentIntentId, status, transactionId]);

  const operationItems: OperationDetailItem[] = [
    { label: "CONCEPTO", value: concept },
    { label: "IMPUESTOS", value: taxesLabel },
    { label: "TRANSACCIÓN", value: transactionId },
  ];

  return (
    <main className="w-full max-w-96 h-dvh sm:max-h-[820px] flex flex-col bg-surface overflow-hidden">
      <TotalToPay
        amount={amount}
        title="PAGO PENDIENTE"
        bgClassName="bg-lilac"
      >
        <p
          aria-live="polite"
          className="mt-4 font-mono italic text-xs font-bold text-center"
        >
          {statusMessage}
        </p>
      </TotalToPay>

      <PaymentProgressBar label={statusMessage} />

      <OperationDetails items={operationItems} />

      <PaymentStatusCard
        iconSrc={clockIcon}
        iconBgClassName="bg-lilac"
        title="Esperando confirmación"
        description="Estamos consultando el estado de tu pago con la entidad bancaria."
        note="No salgas de esta pantalla hasta conocer el resultado de esta operación."
      />
    </main>
  );
}

export default PaymentConfirmation;
