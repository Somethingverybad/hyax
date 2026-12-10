import { useEffect } from "react";
import { createPlayer, videoFeatures } from "@videojs/react";
import { VideoSkin, Video } from "@videojs/react/video";
import skinCss from "@videojs/react/video/skin.css?raw";

const Player = createPlayer({ features: videoFeatures });

export default function VideoJsPlayer({
  src,
  poster,
  autoPlay = true,
  playsInline = true,
  className,
}: {
  src: string;
  poster?: string;
  autoPlay?: boolean;
  playsInline?: boolean;
  className?: string;
}) {
  useEffect(() => {
    if (typeof document === "undefined" || document.querySelector("style[data-vjs-skin]")) return;
    const style = document.createElement("style");
    style.setAttribute("data-vjs-skin", "");
    style.textContent = skinCss;
    document.head.appendChild(style);
  }, []);

  return (
    <Player.Provider>
      <VideoSkin className={className}>
        <Video src={src} poster={poster} autoPlay={autoPlay} playsInline={playsInline} />
      </VideoSkin>
    </Player.Provider>
  );
}
