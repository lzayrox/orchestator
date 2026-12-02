import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = {
    hasError: false,
    message: "",
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || "Unexpected UI error.",
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  private readonly handleReload = () => {
    this.setState({ hasError: false, message: "" });
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-canvas px-6 text-center text-ink">
        <div className="max-w-md space-y-2 rounded-xl border border-rose-500/40 bg-surface/90 p-6">
          <h1 className="text-base font-semibold text-ink">
            Something went wrong
          </h1>
          <p className="font-mono text-xs text-rose-300 break-words">
            {this.state.message}
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }
}
