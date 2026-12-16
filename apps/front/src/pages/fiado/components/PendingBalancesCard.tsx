import NeoButton from "../../../components/NeoButton";
import type { FiadoClient } from "../utils/fiadoTypes";
import { formatMXN } from "../utils/fiadoValidation";

interface PendingBalancesCardProps {
  clients: readonly FiadoClient[];
  onAddDebt: (clientId: string) => unknown;
  onApplyPayment: (clientId: string) => Promise<unknown>;
}

function PendingBalancesCard({
  clients,
  onAddDebt,
  onApplyPayment,
}: PendingBalancesCardProps) {
  return (
    <section className="flex-1 min-h-0 bg-white neo-border flex flex-col overflow-hidden text-black">
      {clients.length === 0 ? (
        <div className="flex-1 px-4 py-4 grid place-items-center text-center">
          <p className="font-mono text-xs font-bold text-black/60">
            Sin saldos de fiado pendientes.
          </p>
        </div>
      ) : (
        <ul className="flex-1 min-h-0 overflow-y-auto divide-y-2 divide-dashed divide-lilac-light">
          {clients.map((client) => (
            <li
              key={client.id}
              className="px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div className="min-w-0 flex flex-col gap-0.5">
                <span className="text-xs font-bold truncate">
                  {client.fullName}
                </span>
                <span className="font-mono text-[10px] text-black/70 tabular-nums">
                  {client.phone} · Límite {formatMXN(client.creditLimit)}
                </span>
              </div>

              <div className="shrink-0 flex items-center gap-1.5">
                <span
                  className={`px-1.5 py-0.5 neo-border-sm font-mono text-[10px] font-bold tabular-nums ${
                    client.balance > 0 ? "bg-pink-neo" : "bg-lilac-light"
                  }`}
                >
                  {formatMXN(client.balance)}
                </span>

                <NeoButton
                  onClick={() => onAddDebt(client.id)}
                  className="px-2 py-1 bg-blue-neo font-mono text-[10px] font-bold uppercase"
                >
                  + Fiar
                </NeoButton>

                {client.balance > 0 && (
                  <NeoButton
                    onClick={() => void onApplyPayment(client.id)}
                    className="px-2 py-1 bg-yellow-neo font-mono text-[10px] font-bold uppercase"
                  >
                    Abonar
                  </NeoButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default PendingBalancesCard;
