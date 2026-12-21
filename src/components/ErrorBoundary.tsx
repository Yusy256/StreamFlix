import React, { Component, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application Error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#060709] px-6 text-zinc-100">
          <div className="max-w-md rounded-xl border border-white/[0.08] bg-[#0D0F14] p-6 text-center shadow-2xl">
            <h1 className="font-display text-lg font-semibold text-white">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-zinc-400">
              {this.state.message.startsWith('{')
                ? 'Unable to sync with your cloud library. Check your sign-in status and retry.'
                : this.state.message}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="mt-5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#060709] hover:bg-amber-400"
            >
              Try Again
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
