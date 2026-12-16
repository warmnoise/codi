import NeoButton from "../../../components/NeoButton";
import { useLongPress } from "../hooks/useLongPress";

interface NumberButtonProps {
  label: string;
  ariaLabel?: string;
  onPress: () => void;
  onLongPress?: () => void;
}

function NumberButton({
  label,
  ariaLabel,
  onPress,
  onLongPress,
}: NumberButtonProps) {
  const pressHandlers = useLongPress({ onPress, onLongPress });

  return (
    <NeoButton
      aria-label={ariaLabel}
      className="min-h-12 grid place-items-center text-2xl font-bold bg-blue-neo"
      {...pressHandlers}
    >
      {label}
    </NeoButton>
  );
}

export default NumberButton;
