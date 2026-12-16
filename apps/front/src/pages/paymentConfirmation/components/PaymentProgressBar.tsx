interface PaymentProgressBarProps {
  /** Porcentaje 0–100 cuando el avance es conocido; si se omite, se anima de forma continua. */
  progress?: number;
  label?: string;
}

function clampProgress(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function PaymentProgressBar({
  progress,
  label = "Consultando estado del pago",
}: PaymentProgressBarProps) {
  const isDeterminate = typeof progress === "number";
  const clampedProgress = isDeterminate ? clampProgress(progress) : undefined;

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clampedProgress}
      className="shrink-0 w-full h-2.5 bg-lilac-light border-y-2 border-black overflow-hidden"
    >
      {isDeterminate ? (
        <div
          className="h-full bg-lilac-dark transition-[width] duration-500 ease-out"
          style={{ width: `${clampedProgress}%` }}
        />
      ) : (
        <div className="h-full w-1/3 bg-lilac-dark animate-progress-slide" />
      )}
    </div>
  );
}

export default PaymentProgressBar;
