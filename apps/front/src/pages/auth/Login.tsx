import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import NeoButton from "../../components/NeoButton";
import { useAuth } from "../../context/authContext";
import { APP_ROUTES } from "../../routes/routes";
import { checkApiHealth } from "../../services/authApi";
import { getApiErrorMessage } from "../../services/httpClient";

type AuthMode = "login" | "register";

function Login() {
  const navigate = useNavigate();
  const { login, registerFirstOwner } = useAuth();

  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [storeId, setStoreId] = useState("str_local_1");
  const [storeName, setStoreName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    checkApiHealth(controller.signal)
      .then((res) => setApiOnline(res.ok === true))
      .catch(() => {
        if (!controller.signal.aborted) {
          setApiOnline(false);
        }
      });

    return () => controller.abort();
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      if (mode === "login") {
        await login(email, password);
      } else {
        await registerFirstOwner({
          storeId,
          storeName,
          ownerName,
          email,
          password,
        });
      }

      navigate(APP_ROUTES.cashAndFinances, { replace: true });
    } catch (error) {
      setErrorMessage(
        getApiErrorMessage(
          error,
          mode === "login"
            ? "No se pudo iniciar sesión."
            : "No se pudo registrar la tienda.",
        ),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="w-full max-w-96 min-h-dvh px-4 py-6 flex flex-col justify-center gap-4 text-black">
      <header className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="bg-yellow-neo neo-border-sm px-2 py-0.5 font-mono text-[10px] font-bold uppercase">
            Pinocchio-R · API
          </span>
          <span
            className={`neo-border-sm px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
              apiOnline === true
                ? "bg-blue-neo"
                : apiOnline === false
                  ? "bg-pink-neo"
                  : "bg-lilac-light"
            }`}
          >
            {apiOnline === true
              ? "API Online"
              : apiOnline === false
                ? "API Offline"
                : "Verificando..."}
          </span>
        </div>

        <h1 className="text-3xl font-bold tracking-tight leading-none">
          {mode === "login" ? "Iniciar sesión" : "Registrar tienda"}
        </h1>
      </header>

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setErrorMessage(null);
          }}
          className={`neo-border py-2 font-mono text-xs font-bold uppercase cursor-pointer ${
            mode === "login" ? "bg-black text-white" : "bg-white text-black"
          }`}
        >
          Entrar
        </button>

        <button
          type="button"
          onClick={() => {
            setMode("register");
            setErrorMessage(null);
          }}
          className={`neo-border py-2 font-mono text-xs font-bold uppercase cursor-pointer ${
            mode === "register" ? "bg-black text-white" : "bg-white text-black"
          }`}
        >
          Nueva tienda
        </button>
      </div>

      <section className="bg-white neo-border overflow-hidden">
        <div className="bg-lilac border-b-3 border-black px-4 py-2.5">
          <h2 className="font-mono text-xs font-bold uppercase">
            {mode === "login"
              ? "Credenciales de acceso"
              : "Primer dueño (OWNER)"}
          </h2>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="p-4 flex flex-col gap-2.5">
          {mode === "register" && (
            <>
              <input
                type="text"
                required
                value={storeId}
                onChange={(event) => setStoreId(event.target.value)}
                placeholder="ID de tienda (ej. str_tienda_1)"
                className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
              />
              <input
                type="text"
                required
                value={storeName}
                onChange={(event) => setStoreName(event.target.value)}
                placeholder="Nombre del negocio"
                className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
              />
              <input
                type="text"
                required
                value={ownerName}
                onChange={(event) => setOwnerName(event.target.value)}
                placeholder="Nombre del dueño"
                className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
              />
            </>
          )}

          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Correo electrónico"
            className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
          />

          <input
            type="password"
            required
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Contraseña"
            className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
          />

          {errorMessage && (
            <p
              role="alert"
              className="px-3 py-2 bg-pink-neo neo-border-sm font-mono text-[11px] font-bold"
            >
              {errorMessage}
            </p>
          )}

          <NeoButton
            type="submit"
            disabled={isSubmitting}
            className="mt-1 w-full py-2.5 px-4 bg-blue-neo font-mono text-xs font-bold uppercase tracking-wide"
          >
            {isSubmitting
              ? "Conectando..."
              : mode === "login"
                ? "Iniciar sesión"
                : "Crear tienda y entrar"}
          </NeoButton>
        </form>
      </section>

      <button
        type="button"
        onClick={() => navigate(APP_ROUTES.cashAndFinances)}
        className="py-1 font-mono text-[11px] font-bold underline underline-offset-2 text-center cursor-pointer"
      >
        Volver sin iniciar sesión
      </button>
    </main>
  );
}

export default Login;
