import { useNavigate } from "react-router";
import OperationDetails from "../../components/OperationDetails";
import PaymentStatusCard from "../../components/PaymentStatusCard";
import TotalToPay from "../../components/TotalToPay";
import checkIcon from "../../icons/check.svg";
import { APP_ROUTES } from "../../routes/routes";
import type { OperationDetailItem } from "../../utils/paymentTypes";
import ApprovedActions from "./components/ApprovedActions";
import { useReceiptActions } from "./hooks/useReceiptActions";

interface PaymentApprovedProps {
  amount?: number;
  concept?: string;
  transactionId?: string;
  taxesLabel?: string;
}

function PaymentApproved({
  amount = 200,
  concept = "PAGO GANSITOS",
  transactionId = "69676769",
  taxesLabel = "IVA INCLUIDO (16%)",
}: PaymentApprovedProps) {
  const navigate = useNavigate();
  const payment = { amount, concept, transactionId };
  const { isSharedFallbackCopied, shareReceipt, saveReceipt } = useReceiptActions({
    payment,
    taxesLabel,
  });

  const operationItems: OperationDetailItem[] = [
    { label: "CONCEPTO", value: concept },
    { label: "IMPUESTOS", value: taxesLabel },
    { label: "TRANSACCIÓN", value: transactionId },
  ];

  function handleNewCharge() {
    navigate(APP_ROUTES.calculator);
  }

  return (
    <main className="w-full max-w-96 h-dvh sm:max-h-[820px] flex flex-col bg-surface overflow-hidden">
      <TotalToPay
        amount={amount}
        title="PAGO CONFIRMADO"
        bgClassName="bg-blue-neo"
      />

      <OperationDetails items={operationItems} />

      <PaymentStatusCard
        iconSrc={checkIcon}
        iconBgClassName="bg-blue-neo"
        title="¡Pago recibido!"
        description="El pago se recibió correctamente. Tu operación está completa."
        note="Puedes guardar o compartir el comprobante de este cobro."
      />

      <ApprovedActions
        onNewCharge={handleNewCharge}
        onShare={shareReceipt}
        onSave={saveReceipt}
        isCopied={isSharedFallbackCopied}
      />
    </main>
  );
}

export default PaymentApproved;
