export type PushMode = "request" | "settings";
export function promptForPermission(state: string, suppressed: boolean): PushMode | null {
  if (suppressed || state === "granted") return null;
  if (state === "denied") return "settings";
  if (state === "prompt" || state === "prompt-with-rationale") return "request";
  return null;
}
