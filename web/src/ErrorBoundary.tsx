import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * Экран вместо белого.
 *
 * Без него исключение в рендере оставляло пустое окно: в логе Rust ничего,
 * в консоли браузера ничего видимого, и человек не понимал, что произошло.
 * Ошибка обязана дойти до глаз — вместе с путём к логу, чтобы было что прислать.
 */

type Props = { children: ReactNode }
type State = { error: Error | null }

/** Куда писать: папка данных приложения, известна и человеку, и поддержке. */
export const LOG_DIR_HINT = '%LOCALAPPDATA%\\MangoMusic\\data\\tmp'

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // В лог Rust это не попадёт: он не видит консоль webview. Зато видно в
    // devtools, если человек их откроет, и не теряется совсем.
    console.error('Mango: ошибка рендера', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    const msg = String(this.state.error?.message || this.state.error || 'неизвестная ошибка')
    return (
      <div className="crash-screen">
        <h1 className="crash-title">Что-то сломалось</h1>
        <p className="crash-text">
          Окно можно перезапустить — музыка и настройки на диске целы.
        </p>
        <pre className="crash-msg">{msg}</pre>
        <p className="crash-hint">
          Если повторится — пришлите этот текст и лог из <code>{LOG_DIR_HINT}</code>.
        </p>
        <button className="crash-btn" onClick={() => window.location.reload()}>
          Перезапустить
        </button>
      </div>
    )
  }
}
