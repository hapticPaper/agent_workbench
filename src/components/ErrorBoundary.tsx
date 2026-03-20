import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback?: (error: Error) => ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      if (this.props.fallback) {
        return this.props.fallback(this.state.error);
      }
      return (
        <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-4">
          <p className="mb-2 text-sm font-medium text-red-400">Render Error</p>
          <pre className="whitespace-pre-wrap font-mono text-xs text-red-400/80">
            {this.state.error.message}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}
