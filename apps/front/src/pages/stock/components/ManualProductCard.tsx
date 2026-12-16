import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import NeoButton from "../../../components/NeoButton";
import type {
  CreateProductInput,
  StockActionResult,
} from "../utils/stockTypes";

const FEEDBACK_MS = 1800;

interface ManualProductCardProps {
  onSaveProduct: (input: CreateProductInput) => Promise<StockActionResult>;
}

function ManualProductCard({ onSaveProduct }: ManualProductCardProps) {
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [barcode, setBarcode] = useState("");
  const [salePriceText, setSalePriceText] = useState("");
  const [unitCostText, setUnitCostText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  function clearFeedback() {
    if (errorMessage) setErrorMessage(null);
    if (savedNotice) setSavedNotice(false);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;

    setIsSubmitting(true);
    try {
      const result = await onSaveProduct({
        name,
        sku,
        barcode,
        salePriceText,
        unitCostText,
      });

      if (!result.ok) {
        setSavedNotice(false);
        setErrorMessage(result.errorMessage ?? "Revisa los campos.");
        return;
      }

      setName("");
      setSku("");
      setBarcode("");
      setSalePriceText("");
      setUnitCostText("");
      setErrorMessage(null);
      setSavedNotice(true);

      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      timerRef.current = window.setTimeout(() => {
        setSavedNotice(false);
      }, FEEDBACK_MS);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="shrink-0 bg-white neo-border overflow-hidden text-black">
      <div className="bg-lilac border-b-3 border-black px-3.5 py-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight">
          Alta manual
        </h2>

        {errorMessage && (
          <span
            role="alert"
            className="bg-pink-neo neo-border-sm px-1.5 py-0.5 font-mono text-[9px] font-bold truncate"
          >
            {errorMessage}
          </span>
        )}

        {savedNotice && !errorMessage && (
          <span
            role="status"
            className="bg-blue-neo neo-border-sm px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase"
          >
            Guardado
          </span>
        )}
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="p-3 flex flex-col gap-2">
        <input
          type="text"
          aria-label="Nombre del producto"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clearFeedback();
          }}
          placeholder="Nombre del producto"
          className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <input
          type="text"
          aria-label="SKU opcional"
          value={sku}
          onChange={(event) => {
            setSku(event.target.value);
            clearFeedback();
          }}
          placeholder="SKU (opcional, ej. SKU-001)"
          className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <input
          type="text"
          aria-label="Código de barras opcional"
          value={barcode}
          onChange={(event) => {
            setBarcode(event.target.value);
            clearFeedback();
          }}
          placeholder="Código de barras (opcional)"
          className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <input
          type="text"
          inputMode="decimal"
          aria-label="Precio venta MXN opcional"
          value={salePriceText}
          onChange={(event) => {
            setSalePriceText(event.target.value);
            clearFeedback();
          }}
          placeholder="Precio venta MXN (opcional)"
          className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <input
          type="text"
          inputMode="decimal"
          aria-label="Costo unitario MXN opcional"
          value={unitCostText}
          onChange={(event) => {
            setUnitCostText(event.target.value);
            clearFeedback();
          }}
          placeholder="Costo unitario MXN (opcional)"
          className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <NeoButton
          type="submit"
          disabled={isSubmitting}
          className="mt-0.5 w-full py-2.5 px-4 flex items-center justify-center bg-blue-neo font-mono text-xs font-bold uppercase tracking-wide"
        >
          {isSubmitting ? "Guardando..." : "Guardar Producto"}
        </NeoButton>
      </form>
    </section>
  );
}

export default ManualProductCard;
