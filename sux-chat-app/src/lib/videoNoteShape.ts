/** Порядок форм при нажатии на кнопку переворота. */
export type VideoNoteShape = "up" | "down" | "parallelogram";

export const videoNoteShape = (flip?: boolean, parallelogram?: boolean): VideoNoteShape =>
  parallelogram ? "parallelogram" : flip ? "down" : "up";

export const nextVideoNoteShape = (shape: VideoNoteShape, premium: boolean): VideoNoteShape =>
  shape === "up" ? "down" : shape === "down" && premium ? "parallelogram" : "up";
