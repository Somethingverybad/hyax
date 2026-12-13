import { Navigate, useParams } from "react-router-dom";

/** Ссылка на комнату wyx.su/room/<id>: открываем «Музыку» прямо на этой комнате. */
export default function RoomLink() {
  const { id } = useParams();
  return <Navigate to="/music" replace state={{ roomId: id }} />;
}
