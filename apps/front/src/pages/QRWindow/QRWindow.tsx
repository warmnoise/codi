import { useEffect } from "react";
import { useNavigate } from "react-router";
import OperationDetails from "../../components/OperationDetails";
import TotalToPay from "../../components/TotalToPay";
import { useCashMovements } from "../../context/cashMovementsContext";
import { APP_ROUTES, type PaymentRouteState } from "../../routes/routes";
import type { OperationDetailItem } from "../../utils/paymentTypes";
import QRActions from "./components/QRActions";
import QRCodeCard from "./components/QRCodeCard";
import { usePaymentQR } from "./hooks/usePaymentQR";
import { useQRActions } from "./hooks/useQRActions";

interface QRWindowProps {
  amount?: number;
  concept?: string;
  transactionId?: string;
  idempotencyKey?: string;
  taxesLabel?: string;
}

function QRWindow({
  amount = 200,
  concept = "COBRO EN TERMINAL",
  transactionId = "PENDIENTE",
  idempotencyKey,
  taxesLabel = "IVA INCLUIDO (16%)",
}: QRWindowProps) {
  const navigate = useNavigate();
  const { registerDirectSale } = useCashMovements();
  const {
    qrImageUrl,
    paymentIntentId,
    transactionId: activeTransactionId,
    isLoading,
    errorMessage,
    requiresAuth,
    outcome,
  } = usePaymentQR({
    amount,
    concept,
    initialTransactionId: transactionId,
    idempotencyKey,
  });

  useEffect(() => {
    if (outcome === "pending") return;

    const nextState: PaymentRouteState = {
      amount,
      concept,
      transactionId: activeTransactionId,
      paymentIntentId: paymentIntentId ?? undefined,
    };

    if (outcome === "processing") {
      navigate(APP_ROUTES.paymentConfirmation, { state: nextState, replace: true });
    } else if (outcome === "approved") {
      navigate(APP_ROUTES.paymentApproved, { state: nextState, replace: true });
    } else if (outcome === "rejected") {
      navigate(APP_ROUTES.paymentRejected, { state: nextState, replace: true });
    }
  }, [activeTransactionId, amount, concept, navigate, outcome, paymentIntentId]);

  const payment = { amount, concept, transactionId: activeTransactionId };
  const { isCopied, copyReference, saveQR, sharePayment } = useQRActions({
    payment,
    qrImageUrl,
  });

  function handleConfirmPaid() {
    registerDirectSale({ amount, method: "CODI" });
    navigate(APP_ROUTES.paymentApproved, {
      state: {
        amount,
        concept,
        transactionId: activeTransactionId,
        paymentIntentId: paymentIntentId ?? undefined,
      },
      replace: true,
    });
  }

  const operationItems: OperationDetailItem[] = [
    { label: "CONCEPTO", value: concept },
    { label: "REF. BANCO", value: activeTransactionId },
    ...(paymentIntentId ? [{ label: "ID CODI / PEY", value: paymentIntentId }] : []),
  ];

  return (
    <main className="w-full max-w-96 h-dvh sm:max-h-[820px] flex flex-col bg-surface overflow-hidden">
      <TotalToPay amount={amount} />

      <OperationDetails items={operationItems} />

      <QRCodeCard
        qrImageUrl={qrImageUrl}
        isLoading={isLoading}
        errorMessage={errorMessage}
        requiresAuth={requiresAuth}
      />

      <QRActions
        onConfirmPaid={handleConfirmPaid}
        onShare={sharePayment}
        onSave={saveQR}
        onCopyRef={copyReference}
        isCopied={isCopied}
        canExportQR={Boolean(qrImageUrl) && !isLoading}
      />
    </main>
  );
}

export default QRWindow;
