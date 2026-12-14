import { Component, type ErrorInfo, type ReactNode } from "react";
import { applog } from "@/lib/applog";

type Props = {
  name: string;
  children: ReactNode;
  fallback?: ReactNode;
};

type State = {
  hasError: boolean;
};

/**
 * Локальная изоляция сбоя для виджетов и оверлеев: если новое поле или неожиданный
 * ответ сервера сломает один блок, ошибка уйдёт в applog, но сам мессенджер не упадёт.
 */
export default class SafeBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const stack = info.componentStack?.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 5).join(" < ");
    applog.error(`widget[${this.props.name}]: ${error?.message || error}${stack ? ` @${stack}` : ""}`);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}
