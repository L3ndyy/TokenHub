import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  children: ReactNode;
  onNavigate?: (id: string) => void;
}

interface State {
  error: Error | null;
  attempt: number;
}

/**
 * Catches a render error in a lazy screen (or a failed chunk import) and shows a way out
 * instead of a blank window. Keyed by view in App, so switching tabs resets it.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[TokenHub] Ошибка экрана:', error, info.componentStack);
  }

  private retry = () => {
    this.setState((state) => ({ error: null, attempt: state.attempt + 1 }));
  };

  private goHome = () => {
    this.setState({ error: null });
    this.props.onNavigate?.('home');
  };

  render() {
    if (!this.state.error) {
      return (
        <div key={this.state.attempt} className="contents">
          {this.props.children}
        </div>
      );
    }

    return (
      <div
        role="alert"
        className="plate mx-auto max-w-lg rounded-xl p-6 text-center"
      >
        <AlertTriangle className="mx-auto size-8 text-[var(--danger)]" strokeWidth={1.5} />
        <h2 className="mt-3 text-[15px] font-semibold">Не удалось открыть раздел</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--muted)]">
          Что-то сломалось при отрисовке. Можно попробовать ещё раз или вернуться на главную —
          настройки и ключи не пострадали.
        </p>
        <p className="mt-2 break-words font-mono text-[11px] text-[var(--muted)]">
          {this.state.error.message}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button size="sm" onClick={this.retry}>
            <RotateCcw className="size-3.5" strokeWidth={1.5} />
            Попробовать снова
          </Button>
          <Button size="sm" variant="ghost" onClick={this.goHome}>
            На главную
          </Button>
        </div>
      </div>
    );
  }
}
