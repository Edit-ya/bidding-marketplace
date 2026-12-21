/** "Rohan Mehta" -> "R***a". Bidder names are masked on the server, so full names never reach other users. */
export function maskName(name: string): string {
  const letters = name.replace(/\s+/g, '');
  if (letters.length <= 2) return `${letters[0] ?? '?'}***`;
  return `${letters[0]}***${letters[letters.length - 1]}`;
}
