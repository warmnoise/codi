import NeoButton from "../../../components/NeoButton";
import retryIcon from "../../../icons/retry.svg";

interface RejectedActionsProps {
  onRetry: () => void;
  onChooseOtherMethod: () => void;
  onCancel: () => void;
}

function RejectedActions({
  onRetry,
  onChooseOtherMethod,
  onCancel,
}: RejectedActionsProps) {
  return (
    <div className="shrink-0 px-5 pt-2 pb-4 flex flex-col gap-2.5">
      <NeoButton
        onClick={onRetry}
        className="w-full py-2.5 px-4 flex items-center justify-center gap-2.5 bg-blue-neo font-mono text-xs font-bold tracking-wide uppercase"
      >
        <img src={retryIcon} alt="" aria-hidden="true" className="size-3.5 object-contain" />
        REINTENTAR COBRO
      </NeoButton>

      <NeoButton
        onClick={onChooseOtherMethod}
        className="w-full py-2.5 px-4 flex items-center justify-center bg-lilac font-mono text-xs font-bold tracking-wide uppercase"
      >
        ELEGIR OTRO MÉTODO
      </NeoButton>

      <button
        type="button"
        onClick={onCancel}
        className="mt-0.5 py-1 font-mono text-[11px] font-bold underline underline-offset-2 text-center text-black cursor-pointer select-none"
      >
        Cancelar y volver al terminal
      </button>
    </div>
  );
}

export default RejectedActions;
