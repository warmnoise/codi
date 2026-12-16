import { Link } from "react-router";
import { APP_ROUTES } from "../../../routes/routes";

interface QRCodeCardProps {
  qrImageUrl: string | null;
  isLoading: boolean;
  errorMessage: string | null;
  requiresAuth?: boolean;
  title?: string;
  caption?: string;
}

function QRCodeCard({
  qrImageUrl,
  isLoading,
  errorMessage,
  requiresAuth = false,
  title = "Escanea y confirma",
  caption = "APUNTA TU CÁMARA PARA ESCANEAR Y VALIDAR",
}: QRCodeCardProps) {
  return (
    <section className="flex-1 min-h-0 px-5 py-3 flex flex-col items-center justify-center text-black">
      <h3 className="shrink-0 text-lg font-bold mb-2.5">
        {title}
      </h3>

      <div className="flex-1 min-h-0 w-full flex items-center justify-center">
        <div className="h-full max-h-52 max-w-full aspect-square bg-white neo-border p-3 grid place-items-center">
          {isLoading && (
            <span className="font-mono text-xs font-bold text-center animate-pulse">
              GENERANDO QR...
            </span>
          )}

          {!isLoading && errorMessage && (
            <div className="flex flex-col items-center gap-2.5 text-center px-1">
              <span className="font-mono text-[11px] font-bold text-lilac-dark leading-snug">
                {errorMessage}
              </span>
              {requiresAuth && (
                <Link
                  to={APP_ROUTES.login}
                  className="bg-yellow-neo neo-border-sm px-2.5 py-1 font-mono text-[10px] font-bold uppercase text-black"
                >
                  Iniciar sesión
                </Link>
              )}
            </div>
          )}

          {!isLoading && !errorMessage && qrImageUrl && (
            <img
              src={qrImageUrl}
              alt="Código QR de pago"
              className="w-full h-full object-contain [image-rendering:pixelated]"
            />
          )}
        </div>
      </div>

      <p className="shrink-0 mt-2.5 font-mono text-[10px] font-bold tracking-wide text-center uppercase">
        {caption}
      </p>
    </section>
  );
}

export default QRCodeCard;
