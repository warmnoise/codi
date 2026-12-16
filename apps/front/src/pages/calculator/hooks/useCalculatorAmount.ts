import { useEffect, useRef, useState } from "react";
import {
  INITIAL_AMOUNT,
  applyCalculatorKey,
  formatAmountForDisplay,
  parseAmount,
  type CalculatorKey,
} from "../utils/amount";

const LIMIT_FEEDBACK_DURATION_MS = 1400;

export function useCalculatorAmount() {
  const [rawAmount, setRawAmount] = useState(INITIAL_AMOUNT);
  const rawAmountRef = useRef(INITIAL_AMOUNT);
  const [isLimitReached, setIsLimitReached] = useState(false);
  const limitTimerRef = useRef<number | null>(null);

  function clearLimitTimer() {
    if (limitTimerRef.current !== null) {
      window.clearTimeout(limitTimerRef.current);
      limitTimerRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      if (limitTimerRef.current !== null) {
        window.clearTimeout(limitTimerRef.current);
      }
    };
  }, []);

  function showLimitFeedback() {
    clearLimitTimer();
    setIsLimitReached(true);

    limitTimerRef.current = window.setTimeout(() => {
      setIsLimitReached(false);
    }, LIMIT_FEEDBACK_DURATION_MS);
  }

  function pressKey(key: CalculatorKey) {
    const result = applyCalculatorKey(rawAmountRef.current, key);
    rawAmountRef.current = result.amount;
    setRawAmount(result.amount);

    if (result.exceededLimit) {
      showLimitFeedback();
    }
  }

  function clearAll() {
    clearLimitTimer();
    setIsLimitReached(false);
    rawAmountRef.current = INITIAL_AMOUNT;
    setRawAmount(INITIAL_AMOUNT);
  }

  function setAmount(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    clearLimitTimer();
    setIsLimitReached(false);
    const next = String(Math.round(amount * 100) / 100);
    rawAmountRef.current = next;
    setRawAmount(next);
  }

  const numericAmount = parseAmount(rawAmount);

  return {
    displayAmount: formatAmountForDisplay(rawAmount),
    numericAmount,
    canCharge: numericAmount > 0,
    isLimitReached,
    pressKey,
    clearAll,
    setAmount,
  };
}
