import { useEffect, useRef } from "react";
import type { MouseEvent, PointerEvent } from "react";

interface UseLongPressOptions {
  onPress: () => void;
  onLongPress?: () => void;
  delayMs?: number;
}

const POINTER_CLICK_GUARD_MS = 500;

function isPrimaryPointer(event: PointerEvent): boolean {
  if (!event.isPrimary) return false;
  if (event.pointerType === "mouse" && event.button !== 0) return false;
  return true;
}

export function useLongPress({
  onPress,
  onLongPress,
  delayMs = 500,
}: UseLongPressOptions) {
  const timerRef = useRef<number | null>(null);
  const isPressingRef = useRef(false);
  const wasLongPressRef = useRef(false);
  const lastPointerTimeRef = useRef(0);

  function cancelTimer() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  function handleNonPointerClick(event: MouseEvent) {
    const isRecentPointer = Date.now() - lastPointerTimeRef.current < POINTER_CLICK_GUARD_MS;
    if (event.detail !== 0 || isRecentPointer) return;

    onPress();
  }

  // Teclas normales (0–9 y .): responden al instante en pointerdown,
  // evitando retrasos o agrupación de toques rápidos en móvil.
  if (!onLongPress) {
    function handleInstantPress(event: PointerEvent) {
      if (!isPrimaryPointer(event)) return;
      lastPointerTimeRef.current = Date.now();
      onPress();
    }

    return {
      onPointerDown: handleInstantPress,
      onClick: handleNonPointerClick,
    };
  }

  // Teclas con toque largo (C): borra al soltar en toque corto, o limpia todo al mantener.
  function handlePointerDown(event: PointerEvent) {
    if (!isPrimaryPointer(event)) return;

    lastPointerTimeRef.current = Date.now();
    isPressingRef.current = true;
    wasLongPressRef.current = false;
    cancelTimer();

    timerRef.current = window.setTimeout(() => {
      wasLongPressRef.current = true;
      isPressingRef.current = false;
      onLongPress?.();
    }, delayMs);
  }

  function handlePointerUp(event: PointerEvent) {
    if (!isPrimaryPointer(event)) return;

    lastPointerTimeRef.current = Date.now();
    cancelTimer();

    if (isPressingRef.current && !wasLongPressRef.current) {
      onPress();
    }

    isPressingRef.current = false;
  }

  function handlePointerCancel() {
    cancelTimer();
    isPressingRef.current = false;
    wasLongPressRef.current = false;
  }

  function handleContextMenu(event: MouseEvent) {
    // Evita que el navegador móvil abra el menú contextual al mantener presionado
    event.preventDefault();
  }

  return {
    onPointerDown: handlePointerDown,
    onPointerUp: handlePointerUp,
    onPointerLeave: handlePointerCancel,
    onPointerCancel: handlePointerCancel,
    onClick: handleNonPointerClick,
    onContextMenu: handleContextMenu,
  };
}
