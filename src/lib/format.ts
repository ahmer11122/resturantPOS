export const fmt = (n: number) => Math.round(n).toLocaleString("en-PK");

/** Strips non-numeric chars while keeping digits and at most one decimal point (up to 2 decimal places). */
export function cleanMoneyInput(raw: string, maxIntDigits = 9): string {
  const stripped = raw.replace(/,/g, "").replace(/[^\d.]/g, "");
  const dot = stripped.indexOf(".");
  if (dot < 0) return stripped.slice(0, maxIntDigits);
  const intPart = stripped.slice(0, dot).slice(0, maxIntDigits);
  const decPart = stripped.slice(dot + 1).replace(/\./g, "").slice(0, 2);
  return `${intPart}.${decPart}`;
}

/** Parses a decimal/comma-formatted PKR string and rounds deterministically to whole rupees (>= 0). */
export function parseMoney(raw: string): number {
  const cleaned = cleanMoneyInput(raw, 12);
  if (!cleaned || cleaned === ".") return 0;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export const rs = (n: number) => `Rs ${fmt(n)}`;

/** Bill-style amount with paisa, e.g. "Rs 1,099.00" (cart and receipts). */
export const rs2 = (n: number) =>
  `Rs ${n.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function compact(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, "")}k`;
  return String(Math.round(n));
}

export const pctChange = (current: number, previous: number) =>
  previous ? ((current - previous) / previous) * 100 : 0;

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const upTo99 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ""}`);
const upTo999 = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} hundred` : "", upTo99(n % 100)].filter(Boolean).join(" ");

/** Whole rupees in words, Pakistani style (lakh, crore), the way paper vouchers write it: "Eighteen thousand four hundred rupees only". */
export function rupeesInWords(amount: number): string {
  const n = Math.floor(Math.abs(amount));
  if (!n) return "";
  const big = [
    [Math.floor(n / 1e7), "crore"],
    [Math.floor(n / 1e5) % 100, "lakh"],
    [Math.floor(n / 1e3) % 100, "thousand"],
  ] as const;
  const s = [...big.filter(([v]) => v).map(([v, w]) => `${upTo999(v)} ${w}`), upTo999(n % 1000)].filter(Boolean).join(" ");
  return `${s[0].toUpperCase()}${s.slice(1)} rupees only`;
}

export const mmss =(sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
