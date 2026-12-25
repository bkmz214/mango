// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { Cover } from './Cover'
import { paintWave } from './waveColor'

it('preserves a blue preview when the full cover cannot be sampled', () => {
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage() {}, getImageData: vi.fn().mockReturnValueOnce({data: new Uint8ClampedArray([0,0,230,255])})
      .mockImplementation(() => { throw new DOMException('blocked', 'SecurityError') }),
  } as unknown as CanvasRenderingContext2D)
  const view = render(<div className="landscape-art"><Cover large src="/large.jpg" alternatives={['/preview.jpg']} onWaveLoad={paintWave} /></div>)
  try {
    const [large, preview] = view.container.querySelectorAll('img')
    for (const img of [preview, large]) {
      Object.defineProperty(img, 'complete', {value: true})
      fireEvent.load(img)
      expect(view.container.firstElementChild?.getAttribute('style')).toContain('rgb(66 66 255)')
    }
  } finally { context.mockRestore(); view.unmount() }
})

it('reads wave artwork on the first load and still displays artwork when CORS is denied', () => {
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([90, 90, 90, 255]) }),
  } as unknown as CanvasRenderingContext2D)
  const src = 'https://is1-ssl.mzstatic.com/example.jpg'
  const view = render(<div className="landscape-art"><div className="landscape-sleeve"><Cover src={src} onWaveLoad={paintWave} fallback="placeholder" /></div></div>)
  try {
    const image = () => view.container.querySelector('img')!
    expect(image().crossOrigin).toBe('anonymous')
    Object.defineProperty(image(), 'complete', { value: true })
    fireEvent.load(image())
    expect(view.container.firstElementChild?.getAttribute('style')).toContain('#e2e2e2')
    view.rerender(<div className="landscape-art" key="next"><Cover src={src + '?next'} onWaveLoad={paintWave} fallback="placeholder" /></div>)
    expect(view.container.firstElementChild?.hasAttribute('style')).toBe(false)
    fireEvent.error(image())
    expect(image().hasAttribute('crossorigin')).toBe(false)
    expect(image().src).toBe(src + '?next')
    fireEvent.error(image())
    expect(view.container.textContent).toBe('placeholder')
  } finally {
    context.mockRestore()
    view.unmount()
  }
})
