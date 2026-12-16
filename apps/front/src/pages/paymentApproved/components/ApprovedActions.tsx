import NeoButton from "../../../components/NeoButton";
import downloadIcon from "../../../icons/download.svg";
import plusIcon from "../../../icons/plus.svg";
import shareIcon from "../../../icons/share.svg";

interface ApprovedActionsProps {
  onNewCharge: () => void;
  onShare: () => void;
  onSave: () => void;
  isCopied: boolean;
}

function ApprovedActions({
  onNewCharge,
  onShare,
  onSave,
  isCopied,
}: ApprovedActionsProps) {
  return (
    <div className="shrink-0 px-5 pt-2 pb-4 flex flex-col gap-2.5">
      <NeoButton
        onClick={onNewCharge}
        className="w-full py-2.5 px-4 flex items-center justify-center gap-2.5 bg-blue-neo font-mono text-xs font-bold tracking-wide uppercase"
      >
        <img src={plusIcon} alt="" aria-hidden="true" className="size-3 object-contain" />
        NUEVO COBRO
      </NeoButton>

      <div className="grid grid-cols-2 gap-2.5">
        <NeoButton
          onClick={onShare}
          className="py-2.5 px-3 flex items-center justify-center gap-2 bg-lilac font-mono text-xs font-bold tracking-wide uppercase"
        >
          <img src={shareIcon} alt="" aria-hidden="true" className="size-3.5 object-contain" />
          {isCopied ? "COPIADO" : "COMPARTIR"}
        </NeoButton>

        <NeoButton
          onClick={onSave}
          className="py-2.5 px-3 flex items-center justify-center gap-2 bg-pink-neo font-mono text-xs font-bold tracking-wide uppercase"
        >
          <img src={downloadIcon} alt="" aria-hidden="true" className="size-3 object-contain" />
          GUARDAR
        </NeoButton>
      </div>
    </div>
  );
}

export default ApprovedActions;
