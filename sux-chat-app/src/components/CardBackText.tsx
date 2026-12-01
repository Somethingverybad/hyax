import type { ReactNode } from "react";

/** Небольшой безопасный набор разметки: заголовок, список, цитата, жирный,
 * курсив и код. HTML и ссылки отображаются текстом. */
function inline(source: string): ReactNode[] {
  return source.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*")) return <em key={index}>{part.slice(1, -1)}</em>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index}>{part.slice(1, -1)}</code>;
    return part;
  });
}

export default function CardBackText({ text }: { text: string }) {
  return <div className="cc-card__markdown">{text.split("\n").map((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={index} className="cc-card__space" />;
    if (/^#{1,2} /.test(trimmed)) return <h3 key={index}>{inline(trimmed.replace(/^#{1,2} /, ""))}</h3>;
    if (/^[-*] /.test(trimmed)) return <p key={index} className="cc-card__list">{inline(trimmed.slice(2))}</p>;
    if (/^> /.test(trimmed)) return <blockquote key={index}>{inline(trimmed.slice(2))}</blockquote>;
    return <p key={index}>{inline(trimmed)}</p>;
  })}</div>;
}
