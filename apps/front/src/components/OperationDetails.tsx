import type { OperationDetailItem } from "../utils/paymentTypes";

interface OperationDetailsProps {
  title?: string;
  items: readonly OperationDetailItem[];
}

function OperationDetails({
  title = "DETALLE DE OPERACIÓN",
  items,
}: OperationDetailsProps) {
  return (
    <section className="shrink-0 px-5 py-3.5 border-b-2 border-dashed border-lilac-light font-mono text-black">
      <h2 className="text-xs font-bold tracking-wide uppercase mb-2">
        {title}
      </h2>

      <dl className="flex flex-col gap-1.5 text-xs">
        {items.map((item) => (
          <div key={item.label} className="flex items-baseline justify-between gap-4">
            <dt className="shrink-0 uppercase">{item.label}</dt>
            <dd className="font-bold text-right uppercase tabular-nums">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default OperationDetails;
