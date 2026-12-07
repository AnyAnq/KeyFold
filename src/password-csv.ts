export const passwordCsvColumns = ['keypocket_type', 'title', 'username', 'password', 'urls', 'notes'];

const formulaPrefix = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u;

export function passwordCsvCell(value: string): string {
  // Double an existing leading apostrophe so KeyPocket can recover the exact value.
  const safe = value.startsWith("'") || formulaPrefix.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function readPasswordCsvCell(value: string): string {
  return value.startsWith("'") ? value.slice(1) : value;
}
