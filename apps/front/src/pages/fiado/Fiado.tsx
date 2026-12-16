import PartialPaymentCard from "./components/PartialPaymentCard";
import PendingBalancesCard from "./components/PendingBalancesCard";
import RegisterClientCard from "./components/RegisterClientCard";
import { useFiadoBook } from "./hooks/useFiadoBook";

function Fiado() {
  const {
    clients,
    partialPaymentText,
    paymentError,
    setPartialPaymentText,
    registerClient,
    addDebtToClient,
    applyPaymentToClient,
  } = useFiadoBook();

  return (
    <main className="flex-1 min-h-0 w-full px-4 py-3.5 flex flex-col gap-3 text-black overflow-hidden">
      <header className="shrink-0 flex items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="w-fit bg-lilac-light neo-border-sm px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide">
            Crédito del comercio
          </span>
          <h1 className="text-2xl font-bold tracking-tight leading-none">
            Libreta de fiado
          </h1>
        </div>

        <span className="shrink-0 bg-white neo-border-sm px-2 py-1 font-mono text-[10px] font-bold uppercase tabular-nums">
          Clientes: {clients.length}
        </span>
      </header>

      <RegisterClientCard onRegister={registerClient} />

      <PartialPaymentCard
        value={partialPaymentText}
        errorMessage={paymentError}
        onChange={setPartialPaymentText}
      />

      <PendingBalancesCard
        clients={clients}
        onAddDebt={addDebtToClient}
        onApplyPayment={applyPaymentToClient}
      />
    </main>
  );
}

export default Fiado;
