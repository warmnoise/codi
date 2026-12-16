import type { ComponentProps } from "react";

const BASE_CLASSES = [
  "neo-border select-none touch-manipulation transition-transform duration-75",
  "enabled:cursor-pointer enabled:active:translate-x-[3px] enabled:active:translate-y-[3px] enabled:active:shadow-none",
  "disabled:opacity-50 disabled:cursor-not-allowed",
].join(" ");

function NeoButton({
  type = "button",
  className = "",
  children,
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type={type}
      className={`${BASE_CLASSES} ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
}

export default NeoButton;