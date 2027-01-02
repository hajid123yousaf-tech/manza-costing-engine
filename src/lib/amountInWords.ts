const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const SCALES = ["", "Thousand", "Million", "Billion", "Trillion"];

/** The name of each currency and of its hundredth part. */
const CURRENCY_WORDS: Record<string, [string, string]> = {
  USD: ["US Dollars", "Cents"],
  EUR: ["Euros", "Cents"],
  GBP: ["Pounds Sterling", "Pence"],
  AED: ["UAE Dirhams", "Fils"],
  CNY: ["Chinese Yuan", "Fen"],
  PKR: ["Pakistani Rupees", "Paisa"],
};

/** 1 to 999. */
function hundreds(n: number): string {
  const words: string[] = [];
  if (n >= 100) words.push(ONES[Math.floor(n / 100)], "Hundred");
  const rest = n % 100;
  if (rest >= 20) words.push(TENS[Math.floor(rest / 10)], ONES[rest % 10]);
  else words.push(ONES[rest]);
  return words.filter(Boolean).join(" ");
}

function wholeInWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  for (let rest = n, i = 0; rest > 0; rest = Math.floor(rest / 1000), i += 1) {
    const group = rest % 1000;
    if (group > 0) parts.unshift([hundreds(group), SCALES[i]].filter(Boolean).join(" "));
  }
  return parts.join(" ");
}

/** 1250.5 in USD is "US Dollars One Thousand Two Hundred Fifty and Cents Fifty Only". */
export function amountInWords(amount: number, currency: string): string {
  const hundredths = Math.round(Math.abs(Number.isFinite(amount) ? amount : 0) * 100);
  const whole = Math.floor(hundredths / 100);
  const part = hundredths % 100;
  const [name, partName] = CURRENCY_WORDS[currency] ?? [currency, "Cents"];
  return `${name} ${wholeInWords(whole)}${part > 0 ? ` and ${partName} ${wholeInWords(part)}` : ""} Only`;
}
