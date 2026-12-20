// One visible MP4 remains the source. All other elements keep their own
// poster, layout and src so dropping srcObject restores native playback.
const MIN_COPIES = 4;
type Video = HTMLVideoElement & { captureStream?: () => MediaStream };
type Group = {
  members: Set<Video>;
  timer?: number;
  source?: Video;
  stream?: MediaStream;
  failed?: boolean;
  watchdog?: number;
};
const groups = new Map<string, Group>();

function release(group: Group, failed = false) {
  const stream = group.stream;
  group.failed = failed;
  group.stream = group.source = undefined;
  window.clearTimeout(group.watchdog);
  if (!stream) return;
  for (const video of group.members) {
    if (video.srcObject !== stream) continue;
    video.srcObject = null;
    void video.play().catch(() => {});
  }
  for (const track of stream.getTracks()) track.stop();
}

function share(group: Group) {
  if (group.failed || group.members.size < MIN_COPIES) return;
  try {
    if (!group.stream) {
      const source = [...group.members].find(v => !v.paused && v.readyState >= 2);
      if (!source?.captureStream) return;
      const stream = source.captureStream();
      group.source = source;
      group.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== "live" || stream.getAudioTracks().length) {
        release(group, true);
        return;
      }
      track.addEventListener("ended", () => {
        if (group.stream === stream) release(group, true);
      }, { once: true });
    }
    const stream = group.stream;
    for (const v of group.members) {
      if (v === group.source || v.srcObject === stream) continue;
      v.srcObject = stream;
      void v.play().catch(() => {
        if (group.stream === stream && v.srcObject === stream) release(group, true);
      });
    }
    window.clearTimeout(group.watchdog);
    group.watchdog = window.setTimeout(() => {
      if (group.stream === stream && [...group.members].some(v => v.paused || v.readyState < 2)) {
        release(group, true);
      }
    }, 1500);
  } catch {
    release(group, true);
  }
}

// Only cached, same-object URLs. No cross-origin capture or extra network load.
export function registerAvatar(video: Video) {
  const key = video.src;
  if (!key.startsWith("blob:") || !video.captureStream) return;
  let group = groups.get(key);
  if (!group) {
    group = { members: new Set() };
    groups.set(key, group);
  }
  const g = group;
  const schedule = () => {
    if (g.failed || g.members.size < MIN_COPIES) return;
    window.clearTimeout(g.timer);
    // Let transient copies disappear during navigation or fast scrolling.
    g.timer = window.setTimeout(() => share(g), 400);
  };
  g.members.add(video);
  if (video.paused || video.readyState < 2) video.addEventListener("playing", schedule, { once: true });
  else schedule();
  return () => {
    video.removeEventListener("playing", schedule);
    g.members.delete(video);
    if (video.srcObject && video.srcObject === g.stream) video.srcObject = null;
    if (g.source === video || g.members.size < MIN_COPIES) {
      window.clearTimeout(g.timer);
      release(g);
      schedule();
    }
    if (!g.members.size) groups.delete(key);
  };
}
