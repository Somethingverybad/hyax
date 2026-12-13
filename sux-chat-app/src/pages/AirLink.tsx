import { Navigate, useParams } from "react-router-dom";

/** Ссылка на эфир wyx.su/air/<id>: открываем комнату (мигрированную из эфира) в «Музыке». */
export default function AirLink() {
  const { id } = useParams();
  return <Navigate to="/music" replace state={{ roomId: id, stationId: id }} />;
}
