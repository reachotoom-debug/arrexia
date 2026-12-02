/** Checks IBAN structure and MOD97-10. It cannot verify a bank account. */
export function hasValidIbanChecksum(value: string): boolean {
  const iban = value.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}(?:0[2-9]|[1-8][0-9]|9[0-8])[A-Z0-9]{11,30}$/.test(iban)) {
    return false;
  }

  let remainder = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    const code = char.charCodeAt(0);
    remainder = code >= 65
      ? (remainder * 100 + code - 55) % 97
      : (remainder * 10 + code - 48) % 97;
  }
  return remainder === 1;
}
