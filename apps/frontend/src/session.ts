const SESSION_TOKEN_KEY = "cloud-ide:dev-jwt";

export function getSessionToken(): string {
  return sessionStorage.getItem(SESSION_TOKEN_KEY) ?? "";
}

export function saveSessionToken(token: string): void {
  sessionStorage.setItem(SESSION_TOKEN_KEY, token.trim());
}

export function clearSessionToken(): void {
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
}
