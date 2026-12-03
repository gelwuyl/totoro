import React from 'react';

export default class PanelErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`[${this.props.name || 'TOTO Panel'}] render error:`, error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="bg-slate-900 border border-rose-800/60 rounded-xl p-6 text-center space-y-3">
          <p className="text-sm font-bold text-rose-300">
            {this.props.name || 'This panel'} encountered a rendering error.
          </p>
          <p className="text-xs text-slate-400">{String(this.state.error?.message || this.state.error)}</p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 transition"
          >
            Retry panel
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
