import NeoButton from "../../../components/NeoButton";
import copyIcon from "../../../icons/copy.svg";
import downloadIcon from "../../../icons/download.svg";
import shareIcon from "../../../icons/share.svg";

interface QRActionsProps {
  onConfirmPaid?: () => void;
  onShare: () => void;
  onSave: () => void;
  onCopyRef: () => void;
  isCopied: boolean;
  canExportQR: boolean;
}

function QRActions({
  onConfirmPaid,
  onShare,
  onSave,
  onCopyRef,
  isCopied,
  canExportQR,
}: QRActionsProps) {
  return (
    <div className="shrink-0 px-5 pt-2 pb-4 flex flex-col gap-2">
      {onConfirmPaid && (
        <NeoButton
          onClick={onConfirmPaid}
          disabled={!canExportQR}
          className="w-full py-2.5 px-4 flex items-center justify-center gap-2 bg-yellow-neo font-mono text-xs font-bold tracking-wide uppercase"
        >
          CONFIRMAR PAGO RECIBIDO
        </NeoButton>
      )}

      <NeoButton
        onClick={onShare}
        disabled={!canExportQR}
        className="w-full py-2.5 px-4 flex items-center justify-center gap-2.5 bg-blue-neo font-mono text-xs font-bold tracking-wide uppercase"
      >
        <img src={shareIcon} alt="" aria-hidden="true" className="size-3.5 object-contain" />
        COMPARTIR
      </NeoButton>

      <div className="grid grid-cols-5 gap-2.5">
        <NeoButton
          onClick={onSave}
          disabled={!canExportQR}
          className="col-span-2 py-2.5 px-2 flex items-center justify-center gap-2 bg-lilac font-mono text-xs font-bold tracking-wide uppercase"
        >
          <img src={downloadIcon} alt="" aria-hidden="true" className="size-3 object-contain" />
          GUARDAR
        </NeoButton>

        <NeoButton
          onClick={onCopyRef}
          className="col-span-3 py-2.5 px-3 flex items-center justify-center gap-2 bg-pink-neo font-mono text-xs font-bold tracking-wide uppercase"
        >
          <img src={copyIcon} alt="" aria-hidden="true" className="size-3.5 object-contain" />
          {isCopied ? "COPIADO" : "COPIAR REF."}
        </NeoButton>
      </div>
    </div>
  );
}

export default QRActions;
