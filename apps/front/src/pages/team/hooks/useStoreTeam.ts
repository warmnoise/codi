import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../../../context/authContext";
import { getOrCreateDeviceId } from "../../../services/apiConfig";
import { checkApiHealth, type UserRole } from "../../../services/authApi";
import { getApiErrorMessage } from "../../../services/httpClient";
import { transferPrimaryDevice } from "../../../services/syncApi";
import {
  createStoreUser,
  listStoreUsers,
  updateStoreUserRole,
  updateStoreUserStatus,
  type StoreUserRecord,
} from "../../../services/usersApi";

interface UsersLoadState {
  scopeKey: string;
  users: StoreUserRecord[];
  errorMessage: string | null;
}

export function useStoreTeam() {
  const { token, storeId, claims } = useAuth();
  const isOwner = claims?.role === "OWNER";
  const canLoadUsers = Boolean(token && storeId && isOwner);
  const scopeKey = `${storeId ?? ""}:${isOwner ? "owner" : "other"}`;

  const [apiOnline, setApiOnline] = useState<boolean | null>(null);
  const [loadState, setLoadState] = useState<UsersLoadState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deviceNotice, setDeviceNotice] = useState<string | null>(null);
  const [isTransferringDevice, setIsTransferringDevice] = useState(false);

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

  useEffect(() => {
    if (!canLoadUsers || !token || !storeId) return;

    const controller = new AbortController();

    listStoreUsers(token, storeId, controller.signal)
      .then((response) => {
        setLoadState({
          scopeKey,
          users: response.users,
          errorMessage: null,
        });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        setLoadState({
          scopeKey,
          users: [],
          errorMessage: getApiErrorMessage(error, "No se pudo cargar el equipo."),
        });
      });

    return () => controller.abort();
  }, [canLoadUsers, scopeKey, storeId, token]);

  const refreshUsers = useCallback(async () => {
    if (!token || !storeId || !isOwner) return;

    try {
      const response = await listStoreUsers(token, storeId);
      setLoadState({
        scopeKey,
        users: response.users,
        errorMessage: null,
      });
    } catch (error) {
      setActionError(getApiErrorMessage(error, "No se pudo actualizar el equipo."));
    }
  }, [isOwner, scopeKey, storeId, token]);

  async function addMember(email: string, password: string, role: UserRole) {
    if (!token || !storeId) {
      return { ok: false, errorMessage: "Inicia sesión como OWNER." };
    }

    try {
      await createStoreUser(token, storeId, {
        email: email.trim(),
        password,
        role,
      });
      setActionError(null);
      await refreshUsers();
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        errorMessage: getApiErrorMessage(error, "No se pudo crear el usuario."),
      };
    }
  }

  async function toggleRole(userRecord: StoreUserRecord) {
    if (!token || !storeId) return;
    const targetId = userRecord.id ?? userRecord.userId;
    if (!targetId) return;

    const nextRole: UserRole = userRecord.role === "OWNER" ? "CASHIER" : "OWNER";
    setActionError(null);

    try {
      await updateStoreUserRole(token, storeId, targetId, nextRole);
      await refreshUsers();
    } catch (error) {
      setActionError(getApiErrorMessage(error, "No se pudo cambiar el rol."));
    }
  }

  async function toggleActive(userRecord: StoreUserRecord) {
    if (!token || !storeId) return;
    const targetId = userRecord.id ?? userRecord.userId;
    if (!targetId) return;

    setActionError(null);

    try {
      await updateStoreUserStatus(token, storeId, targetId, {
        active: !userRecord.active,
      });
      await refreshUsers();
    } catch (error) {
      setActionError(getApiErrorMessage(error, "No se pudo actualizar el estado."));
    }
  }

  async function unlockAccount(userRecord: StoreUserRecord) {
    if (!token || !storeId) return;
    const targetId = userRecord.id ?? userRecord.userId;
    if (!targetId) return;

    setActionError(null);

    try {
      await updateStoreUserStatus(token, storeId, targetId, { unlock: true });
      await refreshUsers();
    } catch (error) {
      setActionError(getApiErrorMessage(error, "No se pudo desbloquear la cuenta."));
    }
  }

  async function claimPrimaryDevice() {
    if (!token || !storeId || !isOwner || isTransferringDevice) return;

    setIsTransferringDevice(true);
    setActionError(null);
    setDeviceNotice(null);

    try {
      const deviceId = getOrCreateDeviceId();
      const result = await transferPrimaryDevice(token, storeId, deviceId);
      setDeviceNotice(`Dispositivo principal actualizado: ${result.primaryDeviceId}`);
    } catch (error) {
      setActionError(
        getApiErrorMessage(error, "No se pudo transferir el dispositivo principal."),
      );
    } finally {
      setIsTransferringDevice(false);
    }
  }

  const activeLoadState = loadState?.scopeKey === scopeKey ? loadState : null;

  return {
    apiOnline,
    isOwner,
    users: activeLoadState?.users ?? [],
    isLoadingUsers: canLoadUsers && activeLoadState === null,
    errorMessage: actionError ?? activeLoadState?.errorMessage ?? null,
    deviceNotice,
    isTransferringDevice,
    addMember,
    toggleRole,
    toggleActive,
    unlockAccount,
    claimPrimaryDevice,
  };
}
