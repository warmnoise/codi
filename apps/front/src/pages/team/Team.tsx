import { useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import NeoButton from "../../components/NeoButton";
import { useAuth } from "../../context/authContext";
import plusIcon from "../../icons/plus.svg";
import { APP_ROUTES } from "../../routes/routes";
import type { UserRole } from "../../services/authApi";
import { useStoreTeam } from "./hooks/useStoreTeam";

function Team() {
  const navigate = useNavigate();
  const { user, claims, isAuthenticated, logout } = useAuth();
  const {
    apiOnline,
    isOwner,
    users,
    isLoadingUsers,
    errorMessage,
    deviceNotice,
    isTransferringDevice,
    addMember,
    toggleRole,
    toggleActive,
    unlockAccount,
    claimPrimaryDevice,
  } = useStoreTeam();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("CASHIER");
  const [formError, setFormError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  async function handleAddMember(event: FormEvent) {
    event.preventDefault();
    if (isCreating) return;

    setIsCreating(true);
    setFormError(null);

    try {
      const result = await addMember(email, password, role);
      if (!result.ok) {
        setFormError(result.errorMessage ?? "No se pudo agregar el usuario.");
        return;
      }

      setEmail("");
      setPassword("");
      setRole("CASHIER");
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <main className="w-full px-4 py-4 flex flex-col gap-4 text-black">
      <header className="flex items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="w-fit bg-lilac-light neo-border-sm px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide">
            Sesión y usuarios
          </span>
          <h1 className="text-2xl font-bold tracking-tight leading-none">
            Equipo
          </h1>
        </div>

        <span
          className={`shrink-0 neo-border-sm px-2 py-1 font-mono text-[10px] font-bold uppercase ${
            apiOnline === true
              ? "bg-blue-neo"
              : apiOnline === false
                ? "bg-pink-neo"
                : "bg-white"
          }`}
        >
          {apiOnline === true
            ? "API Online"
            : apiOnline === false
              ? "API Offline"
              : "API..."}
        </span>
      </header>

      <section className="bg-white neo-border overflow-hidden">
        <div className="bg-yellow-neo border-b-3 border-black px-3.5 py-2 flex items-center justify-between">
          <h2 className="text-sm font-bold tracking-tight">Sesión actual</h2>
          {isAuthenticated && claims && (
            <span className="bg-white neo-border-sm px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase">
              {claims.role}
            </span>
          )}
        </div>

        <div className="p-3.5 flex flex-col gap-3">
          {isAuthenticated && user && claims ? (
            <>
              <div className="flex flex-col gap-0.5 font-mono text-xs">
                <span className="font-bold break-all">{user.email}</span>
                <span className="text-[11px] text-black/70">
                  Tienda: {claims.storeId}
                </span>
              </div>

              <NeoButton
                onClick={() => void logout()}
                className="w-full py-2 px-3 bg-pink-neo font-mono text-xs font-bold uppercase"
              >
                Cerrar sesión
              </NeoButton>

              {isOwner && (
                <>
                  <NeoButton
                    disabled={isTransferringDevice}
                    onClick={() => void claimPrimaryDevice()}
                    className="w-full py-2 px-3 bg-yellow-neo font-mono text-xs font-bold uppercase"
                  >
                    {isTransferringDevice
                      ? "Transfiriendo..."
                      : "Usar este dispositivo como principal"}
                  </NeoButton>

                  {deviceNotice && (
                    <p
                      role="status"
                      className="px-2.5 py-1.5 bg-blue-neo neo-border-sm font-mono text-[10px] font-bold break-all"
                    >
                      {deviceNotice}
                    </p>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <p className="font-mono text-xs font-bold text-black/70">
                Conecta tu cuenta para cobrar con CoDi/Link, guardar productos y sincronizar caja con el servidor.
              </p>

              <NeoButton
                onClick={() => navigate(APP_ROUTES.login)}
                className="w-full py-2.5 px-3 bg-blue-neo font-mono text-xs font-bold uppercase"
              >
                Iniciar sesión / Registrar tienda
              </NeoButton>
            </>
          )}
        </div>
      </section>

      {isAuthenticated && isOwner && (
        <>
          <section className="bg-white neo-border overflow-hidden">
            <div className="bg-lilac border-b-3 border-black px-3.5 py-2">
              <h2 className="text-sm font-bold tracking-tight">
                Agregar integrante
              </h2>
            </div>

            <form onSubmit={(event) => void handleAddMember(event)} className="p-3 flex flex-col gap-2">
              <input
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Correo del integrante"
                className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
              />

              <input
                type="password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Contraseña segura"
                className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRole("CASHIER")}
                  className={`py-1.5 neo-border-sm font-mono text-[10px] font-bold uppercase cursor-pointer ${
                    role === "CASHIER" ? "bg-black text-white" : "bg-white text-black"
                  }`}
                >
                  CASHIER
                </button>
                <button
                  type="button"
                  onClick={() => setRole("OWNER")}
                  className={`py-1.5 neo-border-sm font-mono text-[10px] font-bold uppercase cursor-pointer ${
                    role === "OWNER" ? "bg-black text-white" : "bg-white text-black"
                  }`}
                >
                  OWNER
                </button>
              </div>

              {formError && (
                <p
                  role="alert"
                  className="px-2.5 py-1.5 bg-pink-neo neo-border-sm font-mono text-[10px] font-bold"
                >
                  {formError}
                </p>
              )}

              <NeoButton
                type="submit"
                disabled={isCreating}
                className="mt-0.5 w-full py-2 px-3 flex items-center justify-center gap-2 bg-blue-neo font-mono text-xs font-bold uppercase"
              >
                <img src={plusIcon} alt="" aria-hidden="true" className="size-3 object-contain" />
                {isCreating ? "Creando..." : "Crear usuario"}
              </NeoButton>
            </form>
          </section>

          <section className="bg-white neo-border overflow-hidden">
            <div className="bg-blue-neo border-b-3 border-black px-3.5 py-2 flex items-center justify-between">
              <h2 className="text-sm font-bold tracking-tight">
                Usuarios de la tienda
              </h2>
              <span className="bg-white neo-border-sm px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums">
                {users.length}
              </span>
            </div>

            {errorMessage && (
              <p
                role="alert"
                className="mx-3 mt-3 px-2.5 py-1.5 bg-pink-neo neo-border-sm font-mono text-[10px] font-bold"
              >
                {errorMessage}
              </p>
            )}

            {isLoadingUsers ? (
              <p className="p-4 text-center font-mono text-xs font-bold text-black/60">
                Cargando usuarios...
              </p>
            ) : users.length === 0 ? (
              <p className="p-4 text-center font-mono text-xs font-bold text-black/60">
                Sin usuarios registrados.
              </p>
            ) : (
              <ul className="divide-y-2 divide-dashed divide-lilac-light">
                {users.map((member) => {
                  const memberId = member.id ?? member.userId ?? member.email;
                  return (
                    <li
                      key={memberId}
                      className="p-3 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold break-all">
                          {member.email}
                        </span>
                        <span className="shrink-0 bg-lilac-light neo-border-sm px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase">
                          {member.role}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void toggleRole(member)}
                          className="px-2 py-1 bg-surface neo-border-sm font-mono text-[10px] font-bold uppercase cursor-pointer"
                        >
                          Cambiar rol
                        </button>

                        <button
                          type="button"
                          onClick={() => void toggleActive(member)}
                          className={`px-2 py-1 neo-border-sm font-mono text-[10px] font-bold uppercase cursor-pointer ${
                            member.active ? "bg-pink-neo" : "bg-blue-neo"
                          }`}
                        >
                          {member.active ? "Desactivar" : "Activar"}
                        </button>

                        {member.isLocked && (
                          <button
                            type="button"
                            onClick={() => void unlockAccount(member)}
                            className="px-2 py-1 bg-yellow-neo neo-border-sm font-mono text-[10px] font-bold uppercase cursor-pointer"
                          >
                            Desbloquear
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}

export default Team;
