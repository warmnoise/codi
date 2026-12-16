interface PaymentStatusCardProps {
  iconSrc: string;
  iconBgClassName: string;
  title: string;
  description: string;
  note: string;
}

function PaymentStatusCard({
  iconSrc,
  iconBgClassName,
  title,
  description,
  note,
}: PaymentStatusCardProps) {
  return (
    <section className="flex-1 min-h-0 px-6 py-4 flex flex-col items-center justify-center text-center text-black">
      <div className={`size-20 sm:size-24 ${iconBgClassName} neo-border grid place-items-center mb-4`}>
        <img src={iconSrc} alt="" aria-hidden="true" className="size-10 sm:size-12 object-contain" />
      </div>

      <h3 className="text-xl font-bold">
        {title}
      </h3>

      <p className="mt-2.5 max-w-72 text-sm font-bold leading-snug">
        {description}
      </p>

      <p className="mt-3 max-w-72 font-mono text-[11px] font-bold leading-relaxed">
        {note}
      </p>
    </section>
  );
}

export default PaymentStatusCard;
