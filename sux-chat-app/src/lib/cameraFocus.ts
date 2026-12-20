import { Capacitor, registerPlugin } from "@capacitor/core";

type Point = { x: number; y: number };
const native = registerPlugin<{ focus(p: Point & { front: boolean }): Promise<{ applied: boolean }> }>("CameraFocus");

// getBoundingClientRect уже учитывает CSS scale. Убираем обрезку object-cover
// и зеркало, чтобы получить точку в координатах исходного кадра.
export function framePoint(rect: DOMRect, width: number, height: number, front: boolean, x: number, y: number) {
  const k = Math.max(rect.width / width, rect.height / height);
  const dx = (x - rect.left - rect.width / 2) / (width * k);
  const dy = (y - rect.top - rect.height / 2) / (height * k);
  return { x: 0.5 + (front ? -dx : dx), y: 0.5 + dy };
}

export async function focusCamera(track: MediaStreamTrack, point: Point, front: boolean) {
  if (track.readyState !== "live") return false;
  const supported = navigator.mediaDevices.getSupportedConstraints() as MediaTrackSupportedConstraints & {
    pointsOfInterest?: boolean;
  };
  const caps = track.getCapabilities?.() as { focusMode?: string[] } | undefined;
  if (supported.pointsOfInterest) {
    const target: { pointsOfInterest: Point[]; focusMode?: string } = { pointsOfInterest: [point] };
    if (caps?.focusMode?.includes("continuous")) target.focusMode = "continuous";
    else if (caps?.focusMode?.includes("single-shot")) target.focusMode = "single-shot";
    try {
      await track.applyConstraints({ ...track.getConstraints(), advanced: [target as MediaTrackConstraintSet] });
      return true;
    } catch { /* Возможна нативная фокусировка. */ }
  }
  if (Capacitor.getPlatform() === "ios" && Capacitor.isPluginAvailable("CameraFocus")) {
    return (await native.focus({ ...point, front })).applied;
  }
  return false;
}
