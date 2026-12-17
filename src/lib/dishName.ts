/** Fold a menu name so the same dish at one restaurant can be found again. */
export function dishNameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function dishNamesNear(leftKey: string, rightKey: string): boolean {
  if (!leftKey || !rightKey || leftKey === rightKey) return false;
  if (leftKey.length < 3 || rightKey.length < 3) return false;
  return leftKey.includes(rightKey) || rightKey.includes(leftKey);
}
