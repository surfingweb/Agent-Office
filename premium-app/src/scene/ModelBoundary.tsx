// Keeps one failed model (e.g. a 404 for a character the user's pack does not have) from taking the whole
// scene down: the part that failed shows `fallback` instead, and the error is logged once.
import { Component, type ReactNode } from 'react';

interface Props { what: string; fallback?: ReactNode; children: ReactNode }
interface State { failed: boolean }

export class ModelBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn(`[premium office] ${this.props.what} could not be loaded; showing a placeholder. Rebuild with /agent-office:premium if this is unexpected.`, error);
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}
