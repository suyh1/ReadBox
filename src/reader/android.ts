// Only the installed extension owns the native port. Reader frames never receive one.
type Message = { kind: 'hello' | 'status' | 'back' | 'chunk' | 'file' | 'end' | 'failed'; value: string }
interface Port {
  onMessage: { addListener(callback: (message: Message) => void): void }
  onDisconnect: { addListener(callback: () => void): void }
  postMessage(data: string): void
  disconnect(): void
}
export function attachAndroid() {
  const runtime = (window as Window & { browser?: { runtime: { connectNative(name: string): Port } } }).browser?.runtime
  if (!runtime) return
  let port: Port | undefined
  function connect() {
    if (port) return
    const files: File[] = []
    let chunks: BlobPart[] = []
    const native = port = runtime!.connectNative('readbox')
    native.onDisconnect.addListener(() => {
      if (port === native) port = undefined
    })
    native.onMessage.addListener(({ kind, value }) => {
      if (port !== native) return
      if (kind === 'hello') {
        native.postMessage('ready')
      } else if (kind === 'back') {
        const handled = !window.dispatchEvent(new Event('readbox-back', { cancelable: true }))
        if (!handled) location.replace(location.pathname)
      } else if (kind === 'status') {
        window.dispatchEvent(new CustomEvent('readbox-import', { detail: { message: value } }))
      } else if (kind === 'chunk') {
        chunks.push(Uint8Array.from(atob(value), c => c.charCodeAt(0)))
        native.postMessage('next')
      } else if (kind === 'file') {
        files.push(new File(chunks, value, { type: 'application/epub+zip' }))
        chunks = []
      } else if (kind === 'failed') {
        chunks = []
      } else if (kind === 'end' && files.length) {
        window.dispatchEvent(new CustomEvent('readbox-files', { detail: { files: files.splice(0) } }))
      }
    })
    // Start the handshake after this document can receive the reply.
    native.postMessage('connect')
  }
  window.addEventListener('readbox-copied', () => port?.postMessage('copied'))
  window.addEventListener('pagehide', () => { port?.disconnect(); port = undefined })
  window.addEventListener('pageshow', connect)
  connect()
}
