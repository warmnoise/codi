export const INITIAL_AMOUNT = "0";
export const MAX_AMOUNT = 1_000_000;
const MAX_DECIMAL_DIGITS = 2;

export type CalculatorKey =
  | "0" | "1" | "2" | "3" | "4"
  | "5" | "6" | "7" | "8" | "9"
  | "." | "C";

export interface AmountUpdateResult {
  amount: string;
  exceededLimit: boolean;
}

function hasDecimalPoint(amount: string): boolean {
  return amount.includes(".");
}

function countDecimalDigits(amount: string): number {
  const [, decimals = ""] = amount.split(".");
  return decimals.length;
}

function appendDecimal(currentAmount: string): AmountUpdateResult {
  if (hasDecimalPoint(currentAmount)) {
    return { amount: currentAmount, exceededLimit: false };
  }

  // En $1,000,000 ya no se pueden agregar centavos
  if (Number(currentAmount) >= MAX_AMOUNT) {
    return { amount: currentAmount, exceededLimit: true };
  }

  return { amount: `${currentAmount}.`, exceededLimit: false };
}

function appendDigit(currentAmount: string, digit: string): AmountUpdateResult {
  if (hasDecimalPoint(currentAmount) && countDecimalDigits(currentAmount) >= MAX_DECIMAL_DIGITS) {
    return { amount: currentAmount, exceededLimit: false };
  }

  const nextAmount = currentAmount === INITIAL_AMOUNT ? digit : currentAmount + digit;

  if (Number(nextAmount) > MAX_AMOUNT) {
    return { amount: currentAmount, exceededLimit: true };
  }

  return { amount: nextAmount, exceededLimit: false };
}

function deleteLastCharacter(currentAmount: string): string {
  if (currentAmount.length <= 1) {
    return INITIAL_AMOUNT;
  }

  return currentAmount.slice(0, -1);
}

export function applyCalculatorKey(
  currentAmount: string,
  key: CalculatorKey,
): AmountUpdateResult {
  if (key === "C") {
    return { amount: deleteLastCharacter(currentAmount), exceededLimit: false };
  }

  if (key === ".") {
    return appendDecimal(currentAmount);
  }

  return appendDigit(currentAmount, key);
}

export function parseAmount(rawAmount: string): number {
  return Number(rawAmount);
}

export function formatAmountForDisplay(rawAmount: string): string {
  const [integerPart, decimalPart] = rawAmount.split(".");
  const formattedInteger = Number(integerPart).toLocaleString("es-MX");

  if (hasDecimalPoint(rawAmount)) {
    return `${formattedInteger}.${decimalPart ?? ""}`;
  }

  return formattedInteger;
}
