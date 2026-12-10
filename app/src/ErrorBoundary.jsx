// Keeps one broken part of the page (a bad event, a render bug) from blanking everything:
// the part shows a small "reload" note instead, and the error goes to the console.
import { Component } from 'react';
import { tr } from './i18n.js';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`[agent-office] ${this.props.name ?? 'UI'} crashed:`, error, info?.componentStack ?? '');
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className={`crash ${this.props.className ?? ''}`} role="alert">
        <span>{tr('Something went wrong')} —</span>
        <button type="button" className="chip-btn" onClick={() => window.location.reload()}>{tr('reload')}</button>
      </div>
    );
  }
}
