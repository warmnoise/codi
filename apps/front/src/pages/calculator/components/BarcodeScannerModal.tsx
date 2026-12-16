import { useEffect, useRef, useState } from "react";
import NeoButton from "../../../components/NeoButton";

interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBarcodeDetected: (barcode: string) => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: {
  formats?: string[];
}) => BarcodeDetectorInstance;

export function BarcodeScannerModal({
  isOpen,
  onClose,
  onBarcodeDetected,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [manualCode, setManualCode] = useState("");
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId: number | null = null;

    async function startScanner() {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("La cámara no está disponible en este WebView. Ingresa el código manualmente.");
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const Detector = (
          window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }
        ).BarcodeDetector;

        if (!Detector) {
          setCameraError(
            "Escaneo automático no soportado en este WebView; usa el campo manual abajo.",
          );
          return;
        }

        const detector = new Detector({
          formats: ["ean_13", "ean_8", "upc_a", "code_128", "qr_code"],
        });

        timerId = window.setInterval(() => {
          const video = videoRef.current;
          if (!video || video.readyState < 2) return;
          void detector
            .detect(video)
            .then((codes) => {
              const value = codes[0]?.rawValue?.trim();
              if (value && !cancelled) {
                onBarcodeDetected(value);
              }
            })
            .catch(() => {
              // Ignorar frame fallido
            });
        }, 350);
      } catch {
        if (!cancelled) {
          setCameraError(
            "No se obtuvo permiso de cámara. Concede el permiso o escribe el código manualmente.",
          );
        }
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearInterval(timerId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [isOpen, onBarcodeDetected]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Escáner de código de barras"
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-sm bg-white neo-border p-4 flex flex-col gap-3 text-black">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold uppercase tracking-tight">
            Código de barras
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="bg-pink-neo neo-border-sm px-2.5 py-1 font-mono text-xs font-bold"
          >
            CERRAR
          </button>
        </div>

        <div className="relative w-full aspect-video bg-black neo-border overflow-hidden flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          <div className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 h-0.5 bg-yellow-neo" />
        </div>

        {cameraError && (
          <p className="bg-yellow-neo neo-border-sm px-2.5 py-1.5 font-mono text-[11px] font-bold">
            {cameraError}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = manualCode.trim();
            if (!trimmed) return;
            setManualCode("");
            onBarcodeDetected(trimmed);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Ej. 7501055300075"
            className="flex-1 min-w-0 bg-surface neo-border-sm px-3 py-2 font-mono text-xs focus:outline-none"
          />
          <NeoButton type="submit" className="px-3 py-2 text-xs bg-blue-neo">
            USAR
          </NeoButton>
        </form>
      </div>
    </div>
  );
}
