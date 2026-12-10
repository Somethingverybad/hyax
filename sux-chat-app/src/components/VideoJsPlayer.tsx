import { createPlayer, videoFeatures } from "@videojs/react";
import { VideoSkin, Video } from "@videojs/react/video";
import "@videojs/react/video/skin.css";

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
  return (
    <Player.Provider>
      <VideoSkin className={className}>
        <Video src={src} poster={poster} autoPlay={autoPlay} playsInline={playsInline} />
      </VideoSkin>
    </Player.Provider>
  );
}
