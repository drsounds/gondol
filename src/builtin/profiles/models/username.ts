/** Usernames: the part of a profile's address after /user/. */
export const USERNAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Whether `value` can be a username: 3–32 lowercase letters and digits, single hyphens between. */
export function isValidUsername(value: string): boolean {
  return value.length >= 3 && value.length <= 32 && USERNAME_PATTERN.test(value);
}

/** What a user types, turned into the closest valid username ("Ada Lovelace!" → "ada-lovelace"). */
export function suggestUsername(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}
